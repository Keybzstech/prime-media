import test from 'node:test'
import assert from 'node:assert/strict'
import { selectRelatedArticles } from '../src/lib/relatedArticles.mjs'
import { sanitizePublicArticleBody, publicSummary } from '../src/lib/publicArticleContent.mjs'
import { articlePath } from '../src/lib/publicRoutes.mjs'

test('plain and HTML source lists are omitted without deleting reporting', () => {
  assert.equal(sanitizePublicArticleBody('Original reporting.\n\n## **Sources:**\n- Agency: https://example.org'), 'Original reporting.')
  assert.equal(sanitizePublicArticleBody('<p>Original reporting.</p><p><strong>References:</strong></p><ul><li>Private reference</li></ul>'), '<p>Original reporting.</p>')
  assert.equal(sanitizePublicArticleBody('<p>Original reporting.</p><p>Source: <a href="https://example.org">Agency</a></p>'), '<p>Original reporting.</p>')
  assert.equal(sanitizePublicArticleBody('Original reporting.\n\nSources: https://example.org'), 'Original reporting.')
  assert.equal(publicSummary('<p>Lead.</p><h2>Sources:</h2><p>Private URL</p>'), 'Lead.')
})
test('inline attribution, legitimate links and verification disclosure survive', () => {
  const text = '<p><em>AI-assisted report based on reporting by Agency; not independently verified.</em></p><p>Sources close to the talks said the <a href="https://example.org/licence">licence</a> remains valid.</p>'
  assert.equal(sanitizePublicArticleBody(text), text)
  assert.equal(sanitizePublicArticleBody('According to Agency, the meeting took place.'), 'According to Agency, the meeting took place.')
})
test('only distinct relevant live public articles; shared topic outweighs category', () => {
  const current = {id:'1', slug:'county-schools', title:'Meru opens schools', category:'News', tags:['Education']}
  const articles = [
    current,
    {...current,id:'duplicate'},
    {id:'2',slug:'school-funding',title:'School funding',category:'Politics',tags:['education'],date:'2026-12-18'},
    {id:'3',slug:'county-roads',title:'Meru roads',category:'News',date:'2026-12-19'},
    {id:'4',slug:'county-schools-draft',title:'Meru schools',category:'News',status:'draft'},
    {id:'5',slug:'private',title:'Meru schools',category:'News',status:'published',is_public:false},
    {id:'demo-1',title:'Meru schools',category:'News'},
    {id:'6',slug:'unrelated',title:'Football game',category:'Sports'}
  ]
  assert.deepEqual(selectRelatedArticles(articles,current).map(x=>x.id),['2','3'])
  assert.equal(articlePath(selectRelatedArticles(articles,current)[0]),'/news/school-funding')
  assert.deepEqual(selectRelatedArticles([current],current),[])
})
test('recommendations are deduplicated by canonical route and limited to three', () => {
  const current = {id:'0',title:'Budget',category:'Business'}
  const items = Array.from({length:8}, (_,i)=>({id:String(i+1),slug:i<2?'same':String(i),title:'Budget',category:'Business'}))
  const result = selectRelatedArticles(items,current)
  assert.equal(result.length,3)
  assert.equal(new Set(result.map(articlePath)).size,3)
})

import { readSavedIds, toggleSavedId, isOrdinaryArticleClick } from '../src/lib/readingList.mjs'
test('reading list is local, bounded, deduplicated, and handles malformed storage', () => {
  let stored = '{"unexpected":"object"}'
  const storage = {getItem: () => stored, setItem: (_, value) => { stored = value }}
  assert.deepEqual(readSavedIds(storage), [])
  assert.equal(toggleSavedId('news-1', storage), true)
  assert.deepEqual(readSavedIds(storage), ['news-1'])
  assert.equal(toggleSavedId('news-1', storage), false)
  stored = JSON.stringify([...Array.from({length: 100}, (_, i) => String(i)), 1, '99'])
  assert.equal(readSavedIds(storage).length, 100)
  toggleSavedId('last', storage)
  assert.equal(readSavedIds(storage).length, 100)
  assert.equal(readSavedIds(storage).at(-1), 'last')
  assert.deepEqual(readSavedIds({ getItem: () => { throw Error('blocked') } }), [])
})
test('modified article links retain native browser navigation', () => {
  assert.equal(isOrdinaryArticleClick({button:0}), true)
  for (const key of ['ctrlKey','metaKey','shiftKey','altKey','defaultPrevented']) {
    assert.equal(isOrdinaryArticleClick({button:0,[key]:true}), false)
  }
  assert.equal(isOrdinaryArticleClick({button:1}), false)
})
