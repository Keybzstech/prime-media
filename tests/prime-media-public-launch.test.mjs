import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { availableEditions, editionStories, editionPath, sectionPath, readPublicRoute, filterPublicStories, validEditionDate } from '../src/lib/publicDiscovery.mjs'
import { buildPublicCatalogue } from '../src/lib/publicCatalogue.mjs'
const a = {id:'a',slug:'a-news',title:'Kenya & technology',category:'Technology',summary:'Investment in digital access',tags:['Kenya'],datePublished:'2026-12-20T21:30:00Z',status:'published',is_public:true}
const b = {id:'b',slug:'b-news',title:'Business update',category:'Business',summary:'Kenya exports',datePublished:'2026-12-20T20:59:00Z',status:'published',is_public:true}
test('shareable section, reading list, article and edition routes retain correct scope',()=>{
  assert.equal(sectionPath('All News'),'/')
  assert.equal(sectionPath('Technology'),'/section/technology/')
  assert.deepEqual(readPublicRoute({pathname:'/section/technology/',search:'?q=digital+Kenya'}),{type:'section',category:'Technology',search:'digital Kenya'})
  assert.equal(readPublicRoute({pathname:'/reading-list/'}).type,'saved')
  assert.equal(readPublicRoute({pathname:'/news/a-news'}).value,'a-news')
  assert.equal(readPublicRoute({pathname:'/',hash:'#article-a'}).value,'a')
  assert.equal(readPublicRoute({pathname:editionPath('2026-12-21')}).date,'2026-12-21')
  assert.equal(validEditionDate('2026-02-30'),false)
})
test('edition dates use Nairobi midnight, not UTC or browser timezone',()=>{
  assert.deepEqual(availableEditions([a,b]),['2026-12-21','2026-12-20'])
  assert.deepEqual(editionStories([a,b],'2026-12-21').map(x=>x.id),['a'])
})
test('keyword search combines words across real metadata; saved and section filters compose',()=>{
  assert.deepEqual(filterPublicStories([a,b],{search:'digital KENYA'}).map(r=>r.id),['a'])
  assert.deepEqual(filterPublicStories([a,b],{category:'Technology',savedIds:['b']}),[])
  assert.deepEqual(filterPublicStories([a,b],{savedIds:[]}),[])
})
test('catalogues escape XML, exclude drafts/private/future, use true publication date and recent-news limit',()=>{
  const files=buildPublicCatalogue([a,b,{...a,slug:'private',is_public:false},{...b,slug:'draft',status:'draft'},{...a,slug:'future',datePublished:'2027-01-01T00:00:00Z'},{...b,slug:'old',datePublished:'2026-12-01T00:00:00Z'}],'https://prime.example',new Date('2026-12-21T12:00:00Z'))
  assert.match(files['sitemap.xml'],/https:\/\/prime.example\/news\/old/)
  assert.match(files['news-sitemap.xml'],/Kenya &amp; technology/)
  assert.doesNotMatch(files['news-sitemap.xml'],/\/news\/old/)
  assert.doesNotMatch(files['sitemap.xml'],/\/news\/(private|draft|future)/)
  assert.match(files['sitemap.xml'],/\/edition\/2026-12-21\//)
  assert.match(files['sitemap.xml'],/\/edition\/2026-12-20\//)
  assert.match(files['feed.xml'],/Investment in digital access/)
  assert.match(files['robots.txt'],/Sitemap: https:\/\/prime.example\/news-sitemap.xml/)
})
test('catalogue lists only metadata; article body fetch still requires published and public',()=>{
  const src=readFileSync(new URL('../src/data/articles.js',import.meta.url),'utf8')
  const list=src.slice(src.indexOf('export async function fetchArticles'),src.indexOf('export async function fetchArticleBody'))
  assert.doesNotMatch(list,/\.select\('[^']*,body(?:,|')/)
  const detail=src.slice(src.indexOf('export async function fetchArticleBody'),src.indexOf('export function useLiveArticles'))
  assert.match(detail,/\.select\('body'\)/)
  assert.match(detail,/\.eq\('status', 'published'\)\.eq\('is_public', true\)/)
})
test('missing dated articles never create a fake daily edition',()=>{
  assert.deepEqual(availableEditions([{id:'missing'}]),[])
})
test('view tracking is opt-in and identity is stable per tab',async()=>{
  const {statisticsAllowed,setStatisticsPreference,readershipIdentity}=await import('../src/lib/readerStatistics.mjs')
  const storage=()=>{const m=new Map();return {getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v)}}
  const local=storage(), session=storage()
  assert.equal(statisticsAllowed(local),false)
  setStatisticsPreference(true,local)
  assert.equal(statisticsAllowed(local),true)
  let i=0
  const uuid=()=> '10000000-0000-4000-8000-'+String(++i).padStart(12,'0')
  const first=readershipIdentity(local,session,uuid)
  assert.deepEqual(readershipIdentity(local,session,uuid),first)
  assert.notEqual(readershipIdentity(local,storage(),uuid).sessionId,first.sessionId)
  setStatisticsPreference(false,local)
  assert.equal(statisticsAllowed(local),false)
})

test('sitemap does not create a dated ePaper archive from internal website-test stories',()=>{
  const testStory={...a,slug:'website-test',tags:['website test'],datePublished:'2026-12-22T08:00:00Z'}
  const files=buildPublicCatalogue([testStory],'https://prime.example',new Date('2026-12-23T12:00:00Z'))
  assert.doesNotMatch(files['sitemap.xml'],/\/edition\/2026-12-22\//)
})
