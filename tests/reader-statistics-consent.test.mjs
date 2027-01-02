import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { statisticsAllowed, setStatisticsPreference, readershipIdentity, createArticleViewRecorder, STATISTICS_VISITOR, STATISTICS_SESSION } from '../src/lib/readerStatistics.mjs'

class Storage {
  data = new Map()
  getItem(k) { return this.data.get(k) ?? null }
  setItem(k,v) { this.data.set(k,String(v)) }
  removeItem(k) { this.data.delete(k) }
}
const articleId = '11111111-1111-4111-8111-111111111111'
const uuid = () => '22222222-2222-4222-8222-222222222222'
const setup = () => ({local:new Storage(),session:new Storage(),uuid,articleId})

test('statistics default off and cannot create identifiers without consent', async () => {
  const args = setup()
  assert.equal(statisticsAllowed(args.local), false)
  assert.equal(readershipIdentity(args.local,args.session,uuid), null)
  assert.equal(await createArticleViewRecorder()({...args,client:{rpc(){throw new Error('unexpected request')}}}),false)
  assert.equal(args.local.data.size,0)
  assert.equal(args.session.data.size,0)
})

test('consent uses dedicated identifiers, withdrawal preserves likes and stops measurement', async () => {
  const args = setup()
  args.local.setItem('my_news_visitor_id',articleId)
  assert.equal(setStatisticsPreference(true,args.local,args.session),true)
  const identity = readershipIdentity(args.local,args.session,uuid)
  assert.equal(identity.visitorId,uuid())
  assert.equal(args.local.getItem(STATISTICS_VISITOR),uuid())
  assert.equal(args.session.getItem(STATISTICS_SESSION),uuid())
  assert.equal(setStatisticsPreference(false,args.local,args.session),true)
  assert.equal(args.local.getItem('my_news_visitor_id'),articleId)
  assert.equal(args.local.getItem(STATISTICS_VISITOR),null)
  assert.equal(args.session.getItem(STATISTICS_SESSION),null)
  assert.equal(readershipIdentity(args.local,args.session,uuid),null)
})

test('recording deduplicates concurrent and successful requests and retries errors', async () => {
  const args = setup()
  setStatisticsPreference(true,args.local,args.session)
  let calls = 0
  const client = {async rpc(name,payload) {
    assert.equal(name,'record_article_view')
    assert.equal(payload.p_article_id,articleId)
    assert.equal(payload.p_visitor_id,uuid())
    assert.equal(payload.p_session_id,uuid())
    calls++
    return {error:calls===1 ? new Error('temporary') : null}
  }}
  const record = createArticleViewRecorder()
  assert.deepEqual(await Promise.all([record({...args,client}),record({...args,client})]),[false,false])
  assert.equal(await record({...args,client}),true)
  assert.equal(await record({...args,client}),false)
  assert.equal(calls,2)
  setStatisticsPreference(false,args.local,args.session)
  assert.equal(await record({...args,client,articleId:uuid()}),false)
  assert.equal(calls,2)
})

test('invalid and unavailable identifiers fail closed', async () => {
  const args = setup()
  setStatisticsPreference(true,args.local,args.session)
  assert.equal(readershipIdentity(args.local,args.session,()=> 'invalid'),null)
  const client = {rpc(){throw new Error('must not call')}}
  assert.equal(await createArticleViewRecorder()({...args,client,articleId:'demo-1'}),false)
  assert.equal(await createArticleViewRecorder()({...args,client,session:null}),false)
})

test('article integration requires loaded visible non-test article and privacy page exposes opt-out', async () => {
  const app = await readFile(new URL('../src/App.jsx',import.meta.url),'utf8')
  const privacy = await readFile(new URL('../src/components/PublicInfoPage.jsx',import.meta.url),'utf8')
  assert.match(app,/trackableArticleId = routeKind === 'article'.*!isWebsiteTestArticle\(selected\).*articleBodyBlocks.length > 0/)
  assert.match(app,/document.visibilityState !== 'visible'/)
  assert.match(app,/statisticsAllowed\(local\)/)
  assert.match(privacy,/setStatisticsPreference\(enabled\)/)
  assert.match(privacy,/Previously recorded statistics are not automatically deleted/)
})
