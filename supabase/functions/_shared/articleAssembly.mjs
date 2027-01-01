// Local-model drafts arrive as independently bounded prose-only responses.
// Reject checklists, metadata, sentence repetition and incomplete output rather
// than filling an article with invented facts or mechanically padding it.
export function articleWords(value) {
  return String(value || '').trim().split(/\s+/).filter(Boolean).length
}

export function cleanProseSection(value, maxWords = 140) {
  let text = String(value || '').replace(/\\r\\n|\\n/g, '\n').replace(/\r\n/g, '\n').trim()
  if (!text || /^(?:\s*\[?\s*(?:verification\s*(?:checks|notes)|sources|references|fact\s*sheet|article\s*body|section\s*\d+)\b\s*[:\]]|\s*(?:[-*]|\d+[.)])\s+)/i.test(text)) return ''
  // Metadata appended after genuine prose is excluded, never counted.
  text = text.replace(/\n\s*\[?\s*(?:verification\s*(?:checks|notes)|sources|references|source\s*notes|publication\s*date)\s*[:\]][\s\S]*$/i, '').trim()
  if (/https?:\/\/|<[^>]+>|\x60\x60\x60/.test(text)) return ''
  // Remove a trailing partial sentence when a small model reaches its output cap.
  const terminal = [...text.matchAll(/[.!?]["'”’)]*/gu)].at(-1)
  if (!terminal) return ''
  text = text.slice(0, terminal.index + terminal[0].length).trim()
  const rawParagraphs = text.split(/\n\s*\n/).map(p => p.replace(/\s+/g,' ').trim()).filter(Boolean)
  if (rawParagraphs.some(p => /^(?:[-*]|\d+[.)])\s+/.test(p))) return ''
  // Bound each section at a sentence boundary so three sections can be assembled
  // without one overlong local-model response crowding out the other evidence.
  let remaining = Math.max(70, Math.min(160, Number(maxWords) || 140))
  const paragraphs = []
  for (const paragraph of rawParagraphs) {
    const sentences = paragraph.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}“])/u).map(s => s.trim()).filter(Boolean)
    const kept = []
    for (const sentence of sentences) {
      const count = sentence.split(/\s+/).filter(Boolean).length
      if (kept.length && count > remaining) break
      kept.push(sentence)
      remaining -= count
      if (remaining <= 0) break
    }
    if (kept.length) paragraphs.push(kept.join(' '))
    if (remaining <= 0) break
  }
  return paragraphs.join('\n\n')
}
// All sections must contain genuine prose. Partial results may be supplied back
// to the local model as context; only a 180-word assembled article is saved.
export function mergeProseSections(...inputs) {
  const sections = inputs.map(input => cleanProseSection(input))
  if (!sections.length || sections.some(s=>articleWords(s)<70)) return {body:'',words:0,paragraphs:0,complete:false}
  const seen = new Set(), paragraphs = []
  for (const section of sections) {
    for (const para of section.split(/\n\s*\n/)) {
      const sentences = para.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}“])/u)
      const unique = sentences.filter(sentence => {
        const key = sentence.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
        if (!key || seen.has(key)) return false
        seen.add(key)
        return true
      })
      for (let i=0; i<unique.length; i+=4) {
        const p=unique.slice(i,i+4).join(' ').trim()
        if (p) paragraphs.push(p)
      }
    }
  }
  const body=paragraphs.join('\n\n'), words=articleWords(body)
  return {body,words,paragraphs:paragraphs.length,complete:words>=180&&paragraphs.length>=3&&body.length<=12000}
}
export function assembleProseSections(...inputs) {
  const result=mergeProseSections(...inputs)
  return result.complete?result.body:''
}

// Use distinct evidence slices when they contain enough material for a section.
// Falling back to the entire evidence brief too early makes each section repeat
// the same facts, which the assembly and originality checks correctly reject.
export function selectEvidenceSection(sources, partIndex, minimumWords = 70) {
  const rows = Array.isArray(sources)
    ? sources.filter(source => source && typeof source === 'object')
    : []
  const index = Math.max(0, Math.min(2, Math.trunc(Number(partIndex) || 0)))
  const minimum = Math.max(30, Math.min(300, Math.trunc(Number(minimumWords) || 70)))
  const selected = rows.map(source => {
    const sentences = String(source.text || '').split(/(?<=[.!?])\s+/).filter(Boolean)
    const groups = [[], [], []]
    sentences.forEach((sentence, sentenceIndex) => {
      groups[Math.min(2, Math.floor(sentenceIndex * 3 / Math.max(1, sentences.length)))].push(sentence)
    })
    return { ...source, text: groups[index].join(' ') }
  }).filter(source => articleWords(source.text) >= 30)
  const selectedWords = selected.reduce((total, source) => total + articleWords(source.text), 0)
  return selectedWords >= minimum ? selected : rows
}

// A small model need not certify the quality of its own work. The independent
// database publication gate remains the authority; this note is never public.
export function privateDraftReviewNotes() {
  return ['AI-assisted draft; factual claims, attribution, originality and image rights remain subject to the independent newsroom publication checks.']
}

// Do not ask a small local model to generate a separate factual brief. A
// deterministic, bounded selection keeps source attribution intact and avoids
// the preliminary token-limit loop. It is private input, not article copy.
export function buildAttributedEvidenceBrief(sources, maxWords=620) {
  const rows=(Array.isArray(sources)?sources:[]).filter(s=>s?.publisher&&articleWords(s.text)>0).map(s=>({
    publisher:String(s.publisher).slice(0,160),title:String(s.title||'').slice(0,350),
    published_at:s.published_at||null,evidence_type:s.evidence_type,
    words:String(s.text).replace(/\s+/g,' ').trim().split(' ')
  }))
  if(rows.length<2)return []
  const cap=Math.max(300,Math.min(700,Math.trunc(maxWords||620)))
  const allocations=rows.map(s=>Math.min(s.words.length,Math.floor(cap/rows.length)))
  let remainder=cap-allocations.reduce((a,b)=>a+b,0)
  // Redistribute unused quota from short RSS excerpts to more substantial texts.
  for(let i=0;i<rows.length&&remainder>0;i++){
    const extra=Math.min(rows[i].words.length-allocations[i],remainder)
    allocations[i]+=extra
    remainder-=extra
  }
  return rows.map(({words,...source},i)=>({...source,text:words.slice(0,allocations[i]).join(' ')}))
}


// Mirror the database originality gate: no run of 16 consecutive words from
// any captured publisher text may appear in the generated article body.
function originalityTokens(value) {
  return String(value ?? '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim().split(/\s+/u).filter(Boolean)
}

export function findLongVerbatimRun(body, sources, minWords = 16) {
  const width = Math.max(1, Math.min(64, Math.trunc(Number(minWords) || 16)))
  const sourceSets = (Array.isArray(sources) ? sources : []).map(source => {
    const tokens = originalityTokens(typeof source === 'string' ? source : source?.text)
    const grams = new Set()
    for (let i = 0; i + width <= tokens.length; i++) {
      grams.add(tokens.slice(i, i + width).join(' '))
    }
    return grams
  })
  const tokens = originalityTokens(body)
  for (let i = 0; i + width <= tokens.length; i++) {
    const phrase = tokens.slice(i, i + width).join(' ')
    const sourceIndex = sourceSets.findIndex(grams => grams.has(phrase))
    if (sourceIndex >= 0) return { source_index: sourceIndex, phrase, word_count: width }
  }
  return null
}

// Collect distinct copied runs for a compact local-model rewrite prompt.
// The full captured sources remain in the server-side validator; they are not
// duplicated into the prompt, which can overwhelm smaller local models.
export function findLongVerbatimRuns(body, sources, minWords = 16, maxRuns = 12) {
  const width = Math.max(1, Math.min(64, Math.trunc(Number(minWords) || 16)))
  const limit = Math.max(1, Math.min(32, Math.trunc(Number(maxRuns) || 12)))
  const sourceSets = (Array.isArray(sources) ? sources : []).map(source => {
    const tokens = originalityTokens(typeof source === 'string' ? source : source?.text)
    const grams = new Set()
    for (let i = 0; i + width <= tokens.length; i++) {
      grams.add(tokens.slice(i, i + width).join(' '))
    }
    return grams
  })
  const tokens = originalityTokens(body)
  const phrases = []
  const seen = new Set()
  for (let i = 0; i + width <= tokens.length && phrases.length < limit;) {
    const phrase = tokens.slice(i, i + width).join(' ')
    if (sourceSets.some(grams => grams.has(phrase))) {
      if (!seen.has(phrase)) {
        phrases.push(phrase)
        seen.add(phrase)
      }
      i += width
    } else {
      i++
    }
  }
  return phrases
}
