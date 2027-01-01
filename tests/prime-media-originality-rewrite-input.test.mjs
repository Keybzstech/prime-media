import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {findLongVerbatimRuns} from '../supabase/functions/_shared/articleAssembly.mjs'

const draftSource = readFileSync(new URL('../supabase/functions/news-editorial-draft/index.ts', import.meta.url), 'utf8')

test('collects compact exact-overlap phrases for the local rewrite prompt', () => {
  const phraseA = Array.from({length: 16}, (_, index) => `alpha${index}`).join(' ')
  const phraseB = Array.from({length: 16}, (_, index) => `bravo${index}`).join(' ')
  const body = `Opening words. ${phraseA}. Middle words. ${phraseB}. Closing words.`
  const sources = [{text: `Source one says ${phraseA} and more detail.`}, {text: `Source two says ${phraseB} and more detail.`}]

  assert.deepEqual(findLongVerbatimRuns(body, sources, 16, 12), [phraseA, phraseB])
})

test('keeps full source validation server-side while sending only compact overlap phrases to Qwen', () => {
  assert.match(draftSource, /source_overlap_phrases:overlapPhrases/)
  assert.match(draftSource, /findLongVerbatimRuns\(candidateBody, sourceOverlapTexts, 16, 12\)/)
  assert.match(draftSource, /No sequence of 16 consecutive words/)
  assert.doesNotMatch(draftSource, /source_overlap_texts:sourceOverlapTexts\.map/)
  assert.match(draftSource, /prime_media_researched_article_v19_originality_/)
})
