// Local-model drafts arrive as two independently bounded prose-only responses.
// Reject checklists, metadata, sentence repetition and incomplete output rather
// than filling an article with invented facts or mechanically padding it.
export function articleWords(value) {
  return String(value || '').trim().split(/\s+/).filter(Boolean).length
}

export function cleanProseSection(value) {
  let text = String(value || '').replace(/\\r\\n|\\n/g, '\n').replace(/\r\n/g, '\n').trim()
  if (!text || /^(?:\s*\[?\s*(?:verification\s*(?:checks|notes)|sources|references|fact\s*sheet|article\s*body|section\s*\d+)\b\s*[:\]]|\s*(?:[-*]|\d+[.)])\s+)/i.test(text)) return ''
  // Metadata appended after genuine prose is excluded, never counted.
  text = text.replace(/\n\s*\[?\s*(?:verification\s*(?:checks|notes)|sources|references|source\s*notes|publication\s*date)\s*[:\]][\s\S]*$/i, '').trim()
  if (/https?:\/\/|<[^>]+>|\x60\x60\x60/.test(text)) return ''
  const paragraphs = text.split(/\n\s*\n/).map(p => p.replace(/\s+/g,' ').trim()).filter(Boolean)
  if (paragraphs.some(p => /^(?:[-*]|\d+[.)])\s+/.test(p))) return ''
  return paragraphs.join('\n\n')
}

export function assembleProseSections(first, second) {
  const sections = [first, second].map(cleanProseSection)
  if (sections.some(s => articleWords(s) < 145)) return ''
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
      // Separate long single-paragraph responses at sentence boundaries.
      for (let i=0; i<unique.length; i+=4) {
        const p=unique.slice(i,i+4).join(' ').trim()
        if (p) paragraphs.push(p)
      }
    }
  }
  const body=paragraphs.join('\n\n')
  return articleWords(body)>=300 && paragraphs.length>=3 ? body : ''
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
