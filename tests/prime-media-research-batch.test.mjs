import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {scheduledResearchPayload,selectResearchBatch,chooseAutomatedDraftAction} from '../supabase/functions/_shared/automationPolicy.mjs'
const a={id:'new'}, b={id:'old'}, c={id:'older'}
test('free mode explicitly refuses paid web research',()=>assert.deepEqual(scheduledResearchPayload('a',false),{item_id:'a',allow_paid_research:false,free_only:true}))
test('paid research only when expressly enabled',()=>{assert.equal(scheduledResearchPayload('a',true).allow_paid_research,true);assert.equal(scheduledResearchPayload('a','true').allow_paid_research,false)})
test('free batch has fresh and backlog lanes',()=>assert.deepEqual(selectResearchBatch([a],[b,c],false),[a,b]))
test('deduplicates overlapping lanes',()=>assert.deepEqual(selectResearchBatch([a],[a,b],false),[a,b]))
test('paid mode retains cap of one',()=>assert.deepEqual(selectResearchBatch([a],[b],true),[a]))
test('no work returns empty batch',()=>assert.deepEqual(selectResearchBatch([],[],false),[]))
test('RSS-only is not sent for full article drafting',()=>assert.equal(chooseAutomatedDraftAction('manual',{source_full_text:'x'.repeat(1000),full_text_permission:'unverified'}),null))
test('existing approved fulltext route retained',()=>assert.equal(chooseAutomatedDraftAction('manual',{source_full_text:'x'.repeat(600),full_text_permission:'approved'}),'generate_article_draft'))
test('worker checks existing publication/draft before saving research',()=>{const s=readFileSync(new URL('../supabase/functions/newsroom-automation-worker/index.ts',import.meta.url),'utf8');assert.match(s,/\.is\('published_article_id', null\)\.is\('rewritten_draft', null\)\.eq\('research_editorial_done',false\)\.neq\('research_status','candidate_ready'\)/);assert.match(s,/Promise\.allSettled\(candidates\.map/);assert.match(s,/scheduledResearchPayload\(candidate\.id, scheduledWebResearchEnabled\)/)})

