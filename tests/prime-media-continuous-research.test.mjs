import {test} from 'node:test'
import assert from 'node:assert/strict'
import {retainedResearchEvidence} from '../supabase/functions/_shared/freeResearch.mjs'
import {assessPublisherEvidence} from '../supabase/functions/_shared/researchEligibility.mjs'
import {planRoutineResearchLanes,rankResearchQueueCandidates} from '../supabase/functions/_shared/automationPolicy.mjs'
const now=Date.parse('2026-12-21T08:20:00Z')
const time='2026-12-21T06:00:00Z'
const item={source_id:'origin',original_url:'https://original.example/article',title:'Chile suspends copper mine after river pollution',source_published_at:time}
const publisher=(id,host,extra={})=>({id,enabled:true,usage_permission:'approved',source_type:'rss',rights_status:'approved',full_text_research_allowed:true,rights_reference:'https://'+host+'/rights',source_homepage:'https://'+host,...extra})
const a=publisher('a','first.example'),b=publisher('b','second.example')
const ref={source_id:a.id,url:'https://first.example/news',title:'Chile suspends copper mine after river pollution',evidence_type:'authorized_article_text',published_at:time,text:Array.from({length:320},(_,i)=>'evidence'+i).join(' ')}
const packet={ok:true,function_version:'34-strict-corroboration-source-photo-reference',original_url:item.original_url,sources:[ref]}
test('same-item strict prior evidence survives transient extraction failure without authorizing publication',()=>{
 const retained=retainedResearchEvidence(packet,item,now)
 assert.equal(retained.length,1)
 assert.equal(assessPublisherEvidence(retained,[a],item.source_id).ready,false)
 assert.equal(assessPublisherEvidence(retained,[{...a,rights_status:'revoked'}],item.source_id).accepted.length,0)
 assert.equal(retainedResearchEvidence({...packet,original_url:'https://other.example/article'},item,now).length,0)
 assert.equal(retainedResearchEvidence({...packet,function_version:'legacy'},item,now).length,0)
 assert.equal(retainedResearchEvidence(packet,item,now+4*86400000).length,0)
})
test('discovery-only, origin, undated and future evidence cannot be retained',()=>{
 const bad=[{...ref,evidence_type:'discovery_only'},{...ref,source_id:item.source_id},{...ref,published_at:''},{...ref,published_at:'2026-12-22T00:00:00Z'}]
 assert.deepEqual(retainedResearchEvidence({...packet,sources:bad},item,now),[])
})
test('different event is preferred for the second lane and paid cap remains one',()=>{
 const one={...item,id:'1'},copy={...item,id:'2',original_url:'https://first.example/news',title:'Chile suspends copper mine following river pollution'},other={...item,id:'3',original_url:'https://third.example/news',title:'Kenya launches new health service'}
 assert.deepEqual(planRoutineResearchLanes([one,copy,other],true).map(x=>[x.candidate.id,x.paid]),[['1',true],['3',false]])
 assert.deepEqual(planRoutineResearchLanes([one,copy],false).map(x=>x.candidate.id),['1','2'])
})
test('prior evidence with a distinct potential new publisher receives priority, but no evidence is invented',()=>{
 const origin=publisher('origin','original.example'), fresh=publisher('fresh','fresh.example')
 const almost={...item,id:'near',research_summary:{publisher_domains:['first.example'],independent_source_count:1,evidence_word_count:320}}
 const ordinary={...item,id:'ordinary',title:'Weather forecast regional temperatures'}
 const history=[{id:'b',source_id:b.id,title:item.title,source_published_at:time,original_url:ref.url.replace('first','second'),source_excerpt:'A related article.'}]
 assert.equal(rankResearchQueueCandidates([ordinary,almost],history,[origin,a,b,fresh],{automatic:true})[0].id,'near')
})
test('SQL stage monitor counts only unlinked active work and preserves existing permission guard',async()=>{
 const {readFileSync}=await import('node:fs')
 const sql=readFileSync(new URL('../supabase/migrations/20261221082404_clarify_actionable_newsroom_stage_counts.sql',import.meta.url),'utf8')
 assert.match(sql,/'research_ready',count\(\*\) filter\(where research_status='candidate_ready' and published_article_id is null/)
 assert.match(sql,/'awaiting_review',count\(\*\) filter\(where review_status='pending' and rewritten_draft is not null and published_article_id is null/)
 assert.match(sql,/'preparation_waiting_research'/)
 assert.match(sql,/prime_newsroom_is_admin\(\)/)
 assert.match(sql,/prime_newsroom_has_delegation\('can_view_all_tasks'\)/)
 assert.match(sql,/revoke all on function public.prime_newsroom_stage_counts\(\) from public,anon/)
})
