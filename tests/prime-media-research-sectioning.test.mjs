import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {articleWords, selectEvidenceSection} from '../supabase/functions/_shared/articleAssembly.mjs'

const draft = readFileSync(new URL('../supabase/functions/news-editorial-draft/index.ts', import.meta.url), 'utf8')

function sourceText(label) {
  return Array.from({length: 9}, (_, index) =>
    `${label} team ${index} reported new findings after local officials completed their scheduled review and briefed residents about progress today.`
  ).join(' ')
}

test('uses distinct publisher evidence slices instead of repeating the full evidence brief', () => {
  const sources = [
    {publisher: 'Publisher A', text: sourceText('Alpha')},
    {publisher: 'Publisher B', text: sourceText('Bravo')}
  ]
  const lead = selectEvidenceSection(sources, 0, 70)
  const detail = selectEvidenceSection(sources, 1, 70)

  assert.equal(lead.length, 2)
  assert.equal(detail.length, 2)
  assert.ok(lead.reduce((sum, source) => sum + articleWords(source.text), 0) >= 70)
  assert.ok(lead.every((source, index) => source.text.length < sources[index].text.length))
  assert.notEqual(lead[0].text, detail[0].text)
})

test('keeps the 300-word corroboration gate separate from the 180-word article-body gate', () => {
  assert.match(draft, /300 corroboration words/)
  assert.match(draft, /selectEvidenceSection\(evidenceBrief, partIndex, 70\)/)
  assert.match(draft, /length < 180/)
  assert.doesNotMatch(draft, /The bounded article sections did not reach 300 distinct original words/)
})
