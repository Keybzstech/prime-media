import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { privateVerificationMode, retainPrivateSourceContext, verificationReference, validateVerificationDraft, formatPrivateDraft, isLegacyFormatRejection, verificationRequest } from '../supabase/functions/_shared/manualVerificationDraft.mjs'
import { savedResearchView } from '../src/admin/primeSavedResearch.mjs'
const mode = publishing_mode=>({publishing_mode,approval_mode:publishing_mode,editorial_auto_enabled:true,ai_primary_provider:'ollama',ai_primary_model:'qwen2.5:3b'})
const publisher={id:'s',enabled:true,usage_permission:'approved',rights_status:'partial',full_text_research_allowed:true,rights_reference:'research agreement',source_homepage:'https://news.example.org'}
const primary={source_id:'s',url:'https://news.example.org/story',evidence_type:'authorized_primary_article_text',capture_status:'visible_body_captured',title:'Original story',author:'Reporter',published_at:'2026-12-20T10:00:00Z',text:Array.from({length:350},(_,i)=>'sourceword'+i).join(' ')}
const candidate={id:'q',source_id:'s',original_url:primary.url,source_published_at:primary.published_at,review_status:'pending',published_article_id:null,rewritten_draft:null,research_status:'held',full_text_permission:'not_approved',attribution_text:'Source: Publisher'}
const preview={status:'manual_context_draft_only',review_required:true,auto_gate_unchanged:true,body:Array.from({length:310},(_,i)=>'preview'+i).join(' ')}
const previous={primary_source:primary,manual_editorial_context:preview}
const incoming={primary_source:null,research_summary:{gate:'held'},sources:[],limitations:['Signal timed out']}
test('private preview runs only in explicitly matching manual or automatic mode with local Qwen',()=>{
  assert.equal(privateVerificationMode(mode('manual')),true)
  assert.equal(privateVerificationMode(mode('automatic')),true)
  assert.equal(privateVerificationMode({...mode('automatic'),approval_mode:'manual'}),false)
  assert.equal(privateVerificationMode({...mode('automatic'),ai_primary_provider:'openai'}),false)
})
test('capture and private preview are retained on temporary failure without changing evidence or gate',()=>{
  const merged=retainPrivateSourceContext(incoming,previous,candidate,publisher)
  assert.equal(merged.primary_source,primary)
  assert.equal(merged.manual_editorial_context,preview)
  assert.deepEqual(merged.sources,[])
  assert.equal(merged.research_summary.gate,'held')
  assert.equal(retainPrivateSourceContext({...incoming,limitations:['Publisher marks individual article as restricted; no body extracted.']},previous,candidate,publisher).primary_source,null)
  assert.equal(retainPrivateSourceContext(incoming,previous,candidate,{...publisher,rights_expires_at:'2000-01-01'}).primary_source,null)
  assert.equal(retainPrivateSourceContext(incoming,previous,{...candidate,original_url:'https://news.example.org/other'},publisher).primary_source,null)
})
test('changed body invalidates old private AI preview',()=>{
  const revised={...primary,text:primary.text+' new'}
  const merged=retainPrivateSourceContext({...incoming,primary_source:revised},previous,candidate,publisher)
  assert.equal(merged.primary_source,revised)
  assert.equal(merged.manual_editorial_context,undefined)
})
test('current source rights and expiry protect both local AI and saved source display',()=>{
  const row={...candidate,research_evidence:{...previous,research_summary:{gate:'held'},manual_editorial_context:null}}
  assert.ok(verificationReference(row,publisher))
  assert.equal(verificationReference(row,{...publisher,rights_expires_at:'2000-01-01'}),null)
  assert.ok(savedResearchView(row,{...publisher,rights_status:'approved'}).capture)
  assert.equal(savedResearchView(row,{...publisher,rights_expires_at:'2000-01-01'}).capture,null)
  const output={headline:'A precise example title',body:primary.text,verification_notes:'Independent corroboration remains outstanding.'}
  assert.equal(validateVerificationDraft(output,{...primary,title:primary.title}).ok,false)
})
test('simple desk defaults to metadata list and does not run page-wide intelligence or publish',()=>{
  const manager=readFileSync(new URL('../src/admin/NewsAutomationManager.jsx',import.meta.url),'utf8')
  assert.match(manager,/useState\('simple'\)/)
  assert.match(manager,/select\(workspace === 'simple' \? SIMPLE_QUEUE_FIELDS : QUEUE_FIELDS/)
  assert.match(manager,/workspaceTab === 'simple' \? new Map\(\) : analyzeStories/)
  const list=manager.match(/const SIMPLE_QUEUE_FIELDS = '([^']+)'/)[1]
  assert.doesNotMatch(list,/source_full_text|photo_discovery|research_evidence/)
  const editor=readFileSync(new URL('../src/admin/PrimeSimpleEditingDesk.jsx',import.meta.url),'utf8')
  assert.match(editor,/Save private draft/)
  assert.match(editor,/free_only:true/)
  assert.doesNotMatch(editor,/\.update\(\{|publish_article|schedule_publication/)
})
test('automatic previews never consume rewritten_draft and one-job capacity is enforced',()=>{
  const worker=readFileSync(new URL('../supabase/functions/_shared/manualVerificationDraft.mjs',import.meta.url),'utf8')
  assert.match(worker,/MAX_PER_RUN = 1/)
  assert.match(worker,/prime_media_local_ai_fleet_status/)
  assert.match(worker,/mode==='manual' \? \{rewritten_draft/)
  assert.match(worker,/auto_gate_unchanged:true/)
})
test('source registry must expressly authorize text reuse and specific image fallback',async()=>{
  const {licensedTextReference,registeredImageReuse}=await import('../src/admin/primeLicensedIntake.mjs')
  const row={...candidate,full_text_permission:'approved',image_permission:'approved'}
  const capture={url:primary.url,text:primary.text,captureStatus:'visible_body_captured'}
  assert.equal(licensedTextReference(row,publisher,capture),'')
  assert.equal(registeredImageReuse(row,publisher),false)
  const licensed={...publisher,content_reuse_allowed:true,commercial_republication_allowed:true,image_reuse_allowed:true}
  assert.equal(licensedTextReference(row,licensed,capture),primary.text)
  assert.equal(registeredImageReuse(row,licensed),true)
  assert.equal(licensedTextReference(row,{...licensed,rights_expires_at:'2000-01-01'},capture),'')
  assert.equal(registeredImageReuse({...row,image_permission:'not_approved'},licensed),false)
})

test('publisher photo fallback checks current registry and avoids shadowed URL parser',()=>{
  const endpoint=readFileSync(new URL('../supabase/functions/news-image-download/index.ts',import.meta.url),'utf8')
  assert.match(endpoint,/function recordedSourceImageUrl\(entry: unknown\)/)
  assert.match(endpoint,/sourceImages.some\(\(entry: unknown\) => recordedSourceImageUrl\(entry\) === imageUrl\)/)
  assert.match(endpoint,/publisher.image_reuse_allowed !== true/)
  assert.match(endpoint,/!activeExpiry/)
  assert.match(endpoint,/host\(homepage\) !== host\(articleUrl\)/)
  assert.match(endpoint,/isTrustedAutomation && !licensedImport/)
})

test('recover useful private AI output without changing the wording or padding it to publication length',()=>{
 const sentences=Array.from({length:12},(_,i)=>Array.from({length:22},(_,j)=>(j===0?'Editorial':'editorial')+String.fromCharCode(97+i)+String.fromCharCode(97+j)).join(' ')+'.')
 const single=sentences.join(' ')
 const formatted=formatPrivateDraft(single)
 assert.equal(formatted.replace(/\s+/g,' '),single)
 assert.equal(formatted.split('\n\n').length,3)
 const output={headline:'An original editorial headline',body:single,verification_notes:'Independent corroboration and editorial approval remain necessary.'}
 const vetted=validateVerificationDraft(output,{text:primary.text,title:primary.title,published_at:primary.published_at})
 assert.equal(vetted.ok,true)
 assert.equal(vetted.count,264)
 assert.equal(vetted.needs_expansion,true)
 assert.equal(validateVerificationDraft({...output,body:sentences.slice(0,8).join(' ')},{text:primary.text,title:primary.title,published_at:primary.published_at}).ok,false)
 assert.equal(validateVerificationDraft({...output,body:single+'\nSources: unpublished'}, {text:primary.text,title:primary.title,published_at:primary.published_at}).ok,false)
 const short={...preview,body:formatted,screening_version:2,needs_expansion:true}
 const row={...candidate,research_evidence:{primary_source:primary,manual_editorial_context:short,research_summary:{gate:'held'}}}
 assert.equal(savedResearchView(row,publisher).pilot.needsExpansion,true)
 assert.equal(savedResearchView({...row,research_evidence:{...row.research_evidence,manual_editorial_context:{...short,screening_version:undefined}}},publisher).pilot,null)
})
test('formatting failures are eligible for exactly one recheck, not repeated AI retries',()=>{
 const old={status:'screened_out',reason:'Draft length, paragraphs or verification notes are insufficient.'}
 assert.equal(isLegacyFormatRejection(old),true)
 assert.equal(isLegacyFormatRejection({...old,screening_version:2}),false)
 assert.equal(isLegacyFormatRejection({...old,reason:'Draft contains an extended source-text match.'}),false)
 const row={...candidate,research_evidence:{primary_source:primary,manual_verification_result:old,research_summary:{gate:'held'}}}
 assert.ok(verificationReference(row,publisher))
 assert.equal(verificationReference({...row,research_evidence:{...row.research_evidence,manual_verification_result:{...old,screening_version:2}}},publisher),null)
})

test('confirmed missing bylines are usable only as explicit private verification references',()=>{
 const missing={...primary,author:null,author_status:'unrecorded',metadata_version:1}
 const row={...candidate,research_evidence:{primary_source:missing,research_summary:{gate:'held'}}}
 const ref=verificationReference(row,publisher)
 assert.ok(ref)
 assert.equal(ref.author,null)
 assert.equal(verificationReference({...row,research_evidence:{...row.research_evidence,primary_source:{...missing,metadata_version:undefined}}},publisher),null)
 assert.equal(verificationReference({...row,research_evidence:{...row.research_evidence,primary_source:{...missing,published_at:null}}},publisher),null)
 assert.equal(verificationReference({...row,research_evidence:{...row.research_evidence,primary_source:{...missing,capture_status:'pagination_detected'}}},publisher),null)
 assert.equal(verificationReference({...row,full_text_permission:'approved'},publisher),null)
 assert.match(verificationRequest(ref).prompt,/Do not invent a byline/)
 assert.match(verificationRequest(ref).prompt,/eight consecutive source words/)
 assert.doesNotMatch(verificationRequest(ref,true).prompt,/eight consecutive source words/)
})
