import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { internalArticleHref } from '../src/lib/internalArticleLinks.mjs'
const origin='https://the-prime-media.netlify.app'
test('published content uses only internal article paths',()=>{
 assert.equal(internalArticleHref('/news/kenya-sport',origin),'/news/kenya-sport')
 assert.equal(internalArticleHref(origin+'/news/kenya-sport',origin),'/news/kenya-sport')
 for(const url of ['https://external.example/news/kenya','//external.example/news/kenya','javascript:alert(1)','/admin','/news/a?redirect=https://bad.test','/news/%2Fbad','/news/a#x','/news/../admin','/news\\bad'])assert.equal(internalArticleHref(url,origin),null,url)
})
test('public wire is absent; internal body link filter runs after DOMPurify; source rights are private',()=>{
 const app=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')
 assert.doesNotMatch(app,/<LiveNewsWire\b|prime-live-news-wire/)
 assert.match(app,/keepInternalArticleLinks\(new DOMParser\(\)\.parseFromString\(sanitized/)
 assert.match(app,/href=\{articlePath\(a\)\}/)
 assert.doesNotMatch(app,/<a href=\{selected\.imageSource\}/)
})
test('both draft and revision video fields are null-safe, editorial word threshold matches database',()=>{
 const admin=readFileSync(new URL('../src/admin/AdminDashboard.jsx',import.meta.url),'utf8')
 assert.doesNotMatch(admin,/articleForm\.video_url\.trim\(\)/)
 assert.equal((admin.match(/String\(articleForm\.video_url \?\? ''\)\.trim\(\)/g)||[]).length,2)
 const editorial=readFileSync(new URL('../src/admin/EditorialWorkflow.jsx',import.meta.url),'utf8')
 assert.match(editorial,/length >= 300/)
 const automation=readFileSync(new URL('../src/admin/NewsAutomationManager.jsx',import.meta.url),'utf8')
 assert.doesNotMatch(automation,/Show external headlines in the public Live News Wire/)
})
