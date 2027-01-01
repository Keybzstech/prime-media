import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {verificationFactRequest, validateVerificationFacts, verificationFactDraftRequest,
  validateVerificationDraft, isCopyRecoveryCandidate, isV3RecoveryCandidate, verificationReference, processManualVerificationDrafts} from '../supabase/functions/_shared/manualVerificationDraft.mjs'
import {recentPrimaryResearchPage} from '../supabase/functions/_shared/freeResearch.mjs'
import {assessPublisherEvidence} from '../supabase/functions/_shared/researchEligibility.mjs'

const now=Date.now(), published=new Date(now-3600000).toISOString()
const original='https://publisher.example.org/report'
const publisher={id:'origin',name:'Example Publisher',enabled:true,usage_permission:'approved',rights_status:'partial',full_text_research_allowed:true,rights_reference:'Confirmed research permission',source_homepage:'https://publisher.example.org',source_type:'rss'}
const anchors=['council met on the waterfront','committee reviewed the public proposal','residents submitted written comments earlier','staff described the repair plan','members requested further information']
const facts=['The waterfront hosted the council meeting.','The panel considered a proposal available to the public.','Local people had sent feedback in writing.','The workforce explained planned maintenance to members.','Additional details were sought by the group.']
const sourceText=anchors.map((anchor,i)=>anchor+' '+Array.from({length:68},(_,j)=>'source'+String.fromCharCode(97+i)+String(j)).join(' ')).join('\n\n')
const ref={publisher:publisher.name,title:'A review of infrastructure plans',author:'Reporter',url:original,published_at:published,text:sourceText}
const primary={source_id:publisher.id,url:original,evidence_type:'authorized_primary_article_text',capture_status:'visible_body_captured',metadata_version:1,paragraph_count:5,captured_paragraphs:5,title:ref.title,author:ref.author,text:ref.text,published_at:published,retrieved_at:new Date(now-1000).toISOString()}
const evidence={ok:true,function_version:'35-strict-corroboration-retained-evidence',primary_source:primary,research_summary:{gate:'held'},limitations:[]}
const row={id:'story',source_id:publisher.id,title:ref.title,original_url:original,source_published_at:published,review_status:'pending',published_article_id:null,rewritten_draft:null,research_status:'held',full_text_permission:'not_approved',attribution_text:'Source: Example Publisher',updated_at:published,research_evidence:evidence}
const factResponse={facts:facts.map((fact,i)=>({fact,anchor:anchors[i]}))}
const rejection={status:'screened_out',reason:'Draft contains an extended source-text match.',screening_version:2}

test('fact extraction accepts source-anchored notes and writer receives no body or anchors',()=>{
  assert.deepEqual(verificationFactRequest(ref).source_input,ref)
  const result=validateVerificationFacts(factResponse,ref)
  assert.deepEqual(result,{ok:true,facts})
  const writer=verificationFactDraftRequest(ref,result.facts)
  assert.equal(writer.source_input.text,undefined)
  assert.equal(writer.source_input.title,undefined)
  assert.deepEqual(writer.source_input.facts,facts)
  for(const anchor of anchors)assert(!JSON.stringify(writer.source_input).includes(anchor))
  assert(!validateVerificationFacts({facts:factResponse.facts.map(x=>({...x,anchor:'an invented unsupported sentence'}))},ref).ok)
  assert(!validateVerificationFacts({facts:factResponse.facts.map(x=>({...x,fact:x.fact+' Involved 999997 objects.'}))},ref).ok)
  assert(!validateVerificationFacts({facts:factResponse.facts.map((x,i)=>({...x,fact:sourceText.split('\n\n')[i].split(' ').slice(0,14).join(' ')}))},ref).ok)
})
test('only older copying failures get a single new recovery attempt',()=>{
  assert(isCopyRecoveryCandidate(rejection))
  assert(!isCopyRecoveryCandidate({...rejection,generation_version:3}))
  assert(!isCopyRecoveryCandidate({...rejection,reason:'Local AI generation failed'}))
  assert(verificationReference({...row,research_evidence:{...evidence,manual_verification_result:rejection}},publisher))
  assert(!verificationReference({...row,research_evidence:{...evidence,manual_verification_result:{...rejection,generation_version:4}}},publisher))
})
test('reuses only an exact recent complete capture, not restricted, expired, unrelated or license-dependent material',()=>{
  const cache=recentPrimaryResearchPage(row,publisher,original,now)
  assert.equal(cache.cleaned,sourceText)
  const mutated=patch=>({...row,research_evidence:{...evidence,primary_source:{...primary,...patch}}})
  assert.equal(recentPrimaryResearchPage(mutated({retrieved_at:new Date(now-7*3600000).toISOString()}),publisher,original,now),null)
  assert.equal(recentPrimaryResearchPage(mutated({captured_paragraphs:4}),publisher,original,now),null)
  assert.equal(recentPrimaryResearchPage(mutated({metadata_version:undefined}),publisher,original,now),null)
  assert.equal(recentPrimaryResearchPage({...row,review_status:'rejected'},publisher,original,now),null)
  assert.equal(recentPrimaryResearchPage(row,{...publisher,rights_expires_at:published},original,now),null)
  assert.equal(recentPrimaryResearchPage(row,{...publisher,full_text_research_allowed:false},original,now),null)
  assert.equal(recentPrimaryResearchPage(row,publisher,'https://publisher.example.org/other',now),null)
  assert.equal(recentPrimaryResearchPage({...row,research_evidence:{...evidence,limitations:['Publisher marks individual article as restricted.']}},publisher,original,now),null)
  const u='https://news.mongabay.com/2026/12/test-article/'
  assert.equal(recentPrimaryResearchPage({...mutated({url:u}),original_url:u},{...publisher,source_homepage:'https://news.mongabay.com'},u,now),null)
  // Same source still cannot count towards independence even with a valid body.
  assert(!assessPublisherEvidence([{source_id:publisher.id,url:original,text:cache.cleaned,evidence_type:'authorized_article_text'}],[publisher],publisher.id).ready)
})
test('cached captures still enter current source title/date/duplicate screening and no strict gate is removed',()=>{
  const endpoint=readFileSync(new URL('../supabase/functions/news-article-research/index.ts',import.meta.url),'utf8')
  assert.match(endpoint,/const page = cached \|\| await fetchCleanArticle\(pageUrl,match.source\)/)
  assert.match(endpoint,/fit\.score >= 0\.5 && !nearDuplicateEvidence\(page\.cleaned/)
  assert.match(endpoint,/independent\.length >= 2 && publisherDomains\.length >= 2 && evidenceWords >= 300/)
})
// Exercise both modes and the one-job-at-a-time resume behavior against a fake
// database implementing just the worker's RPC and optimistic patch contracts.
function localFixture(mode,initialRow){
  let state=structuredClone(initialRow), settings={publishing_mode:mode,approval_mode:mode,editorial_auto_enabled:true,ai_primary_provider:'ollama',ai_primary_model:'qwen2.5:3b'}
  const jobs=new Map()
  const get=(obj,key)=>key.split(/->>?/).reduce((val,k)=>val?.[k],obj)
  const db={
    from(table){
      const filters=[];let patch=null
      const values=()=>table==='newsroom_ingestion_queue'?[state]:table==='newsroom_automation_settings'?[{...settings,id:1}]:table==='newsroom_news_sources'?[publisher]:[]
      const rows=()=>values().filter(r=>filters.every(f=>f(r)))
      const chain={select(){return chain},eq(k,v){filters.push(r=>String(get(r,k))===String(v));return chain},
        is(k,v){filters.push(r=>v===null?get(r,k)==null:get(r,k)===v);return chain},
        not(k,op,v){filters.push(r=>get(r,k)!=null);return chain},in(k,vs){filters.push(r=>vs.some(v=>String(v)===String(get(r,k))));return chain},
        order(){return chain},limit(){return chain},update(value){patch=value;return chain},
        maybeSingle(){const first=rows()[0];if(patch&&first)Object.assign(state,patch);return Promise.resolve({data:first||null,error:null})},
        then(resolve){return Promise.resolve({data:rows(),error:null}).then(resolve)}
      };return chain
    },
    rpc(name,args){
      if(name==='prime_media_local_ai_fleet_status')return Promise.resolve({data:{queued:[...jobs.values()].filter(j=>j.status==='queued').length,processing:0}})
      if(name==='prime_media_enqueue_or_reuse_local_ai_job'){
        const key=args.p_request_key
        if(!jobs.has(key))jobs.set(key,{id:key,status:'queued',request:args.p_request_payload})
        return Promise.resolve({data:key})
      }
      if(name==='prime_media_get_local_ai_job_result')return {maybeSingle:()=>Promise.resolve({data:jobs.get(args.p_job_id)})}
      throw new Error(name)
    }
  }
  return {db,settings,jobs,get state(){return state}}
}
const sentences=Array.from({length:12},(_,i)=>Array.from({length:23},(_,j)=> (j===0?'Editorial':'editorial')+String.fromCharCode(97+i)+String.fromCharCode(97+j)).join(' ')+'.')
const draft={headline:'A private draft for newsroom verification',body:sentences.join(' '),verification_notes:'Claims and independent corroboration remain subject to further editorial checks.'}
test('two separate resumable jobs keep automatic preview private and manual mode at draft',async()=>{
  assert(validateVerificationDraft(draft,ref).ok)
  for(const mode of ['manual','automatic']){
    const f=localFixture(mode,{...row,research_evidence:{...evidence,manual_verification_result:rejection}})
    const run=()=>processManualVerificationDrafts(f.db,f.settings)
    let r=await run();assert.equal(r.pending,1);assert.equal(f.jobs.size,1)
    r=await run();assert.equal(f.jobs.size,1);assert.equal(r.pending,0)
    const first=[...f.jobs.values()][0];first.status='completed';first.result_payload=factResponse
    r=await run();assert.equal(r.pending,1);assert.equal(f.jobs.size,2)
    const writer=[...f.jobs.values()][1];assert.deepEqual(writer.request.source_input.facts,facts)
    writer.status='completed';writer.result_payload=draft
    r=await run();assert.equal(r.saved,1);assert.equal(f.jobs.size,2)
    assert.equal(f.state.research_status,'held');assert.equal(f.state.review_status,'pending');assert.equal(f.state.published_article_id,null)
    assert.equal(f.state.research_evidence.manual_editorial_context.auto_gate_unchanged,true)
    assert.deepEqual(f.state.research_evidence.manual_fact_notes.notes,facts)
    assert.equal(Boolean(f.state.rewritten_draft),mode==='manual')
    assert.equal((await run()).submitted,0)
  }
})
test('failure of the new facts stage is terminal for this capture; no endless generation',async()=>{
  const f=localFixture('automatic',row)
  const run=()=>processManualVerificationDrafts(f.db,f.settings)
  await run();const first=[...f.jobs.values()][0];first.status='completed';first.result_payload={facts:[]}
  const r=await run();assert.equal(r.screened_out,1);assert.equal(f.state.research_evidence.manual_verification_result.generation_version,4)
  assert.equal((await run()).submitted,0);assert.equal(f.jobs.size,1)
})

test('live-style longer exact anchors and research notes can be used, but copied public-facing writing is still rejected',()=>{
  const extended=factResponse.facts.map((x,i)=>({...x,anchor:sourceText.split('\n\n')[i].split(' ').slice(0,30).join(' ')}))
  assert(!validateVerificationFacts({facts:extended},ref).ok)
  assert(validateVerificationFacts({facts:extended},ref,{allowResearchExcerpts:true}).ok)
  const old={status:'screened_out',generation_version:3,reason:'Insufficient source-anchored factual notes for a private draft.'}
  assert(isV3RecoveryCandidate(old))
  assert(!isV3RecoveryCandidate({...old,generation_version:4}))
  const compact={headline:'A starter for the editing desk',body:sentences.slice(0,8).join(' '),verification_notes:'Independent reporting still requires review.'}
  assert(!validateVerificationDraft(compact,ref).ok)
  const starter=validateVerificationDraft(compact,ref,{shortPrivate:true})
  assert(starter.ok && starter.needs_expansion && starter.count>=180 && starter.count<300)
  assert(!validateVerificationDraft({...compact,body:sentences.slice(0,7).join(' ')},ref,{shortPrivate:true}).ok)
  assert(!validateVerificationDraft({...compact,body:sourceText},{...ref},{shortPrivate:true}).ok)
})

test('short starter and source notes remain private and visible only under active research rights',async()=>{
  const {savedResearchView}=await import('../src/admin/primeSavedResearch.mjs')
  const body=sentences.slice(0,8).join(' ')
  const context={status:'manual_context_draft_only',review_required:true,auto_gate_unchanged:true,generation_version:4,screening_version:2,needs_expansion:true,body}
  const notes={status:'research_reference_only',review_required:true,notes:facts}
  const item={...row,research_evidence:{...evidence,manual_editorial_context:context,manual_fact_notes:notes}}
  assert(savedResearchView(item,publisher).pilot.needsExpansion)
  assert.deepEqual(savedResearchView(item,publisher).factNotes,facts)
  assert(!savedResearchView(item,{...publisher,rights_status:'revoked'}).pilot)
  assert(!savedResearchView(item,{...publisher,rights_status:'revoked'}).factNotes)
  assert(!savedResearchView({...item,research_evidence:{...item.research_evidence,manual_editorial_context:{...context,generation_version:3}}},publisher).pilot)
})
