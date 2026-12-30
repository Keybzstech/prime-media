import {test} from 'node:test'
import assert from 'node:assert/strict'
import {findLongVerbatimRun} from '../supabase/functions/_shared/articleAssembly.mjs'

const source = 'The ministry confirmed that travel restrictions would remain in force until health authorities completed their assessment and issued updated guidance to travellers.'

test('rejects a copied run of sixteen consecutive source words', () => {
  const copied = 'Officials said the ministry confirmed that travel restrictions would remain in force until health authorities completed their assessment and issued updated guidance to travellers.'
  const match = findLongVerbatimRun(copied, [{text: source}])
  assert.equal(match?.word_count, 16)
  assert.equal(match?.source_index, 0)
})

test('accepts a genuinely restructured paraphrase with no sixteen-word source run', () => {
  const paraphrase = 'Kuwaiti authorities removed the entry measure, allowing Kenyan travellers to reach the country directly instead of completing a three-week stay elsewhere.'
  assert.equal(findLongVerbatimRun(paraphrase, [{text: source}]), null)
})

test('supports multiple publisher texts and a configurable overlap threshold', () => {
  const other = 'Officials urged neighbouring states to reconsider their restrictions after Kenya reported that its outbreak response had ended.'
  const copied = 'Officials urged neighbouring states to reconsider their restrictions after Kenya reported that its outbreak response had ended.'
  assert.equal(findLongVerbatimRun(copied, [{text: source}, {text: other}], 12)?.source_index, 1)
  assert.equal(findLongVerbatimRun(copied, [{text: source}, {text: other}], 20), null)
})
