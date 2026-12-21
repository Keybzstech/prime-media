import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { BUCKET } from './PrimeMediaLibrary.mjs'
import { savedResearchView } from './primeSavedResearch.mjs'
import { licensedTextReference, registeredImageReuse } from './primeLicensedIntake.mjs'
import { QUEUE_PAGE_SIZE } from './PrimeNewsroomStages.mjs'
import { publicHttps } from './PrimeImageDiscovery.mjs'
import { OLLAMA_BASE_URL } from './PrimeEditorialEngine.mjs'
import { verificationFactRequest, validateVerificationFacts, verificationFactDraftRequest, validateVerificationDraft } from '../../supabase/functions/_shared/manualVerificationDraft.mjs'
import './PrimeSimpleEditingDesk.css'

const PhotoTools = lazy(() => import('./PrimeImageDiscovery.jsx'))
const DETAILS = 'id,source_id,source_name,title,original_url,source_excerpt,source_full_text,source_images,photo_discovery,full_text_permission,image_permission,source_published_at,fetched_at,review_status,research_status,research_evidence,attribution_text,rewritten_draft,review_notes,reviewed_at,published_article_id,selected_media_id'
const PUBLISHER = 'id,name,enabled,usage_permission,full_text_research_allowed,rights_status,rights_reference,rights_management_mode,rights_expires_at,source_homepage,commercial_republication_allowed,content_reuse_allowed,image_reuse_allowed'
const stages = [['pending','All pending'],['needs_review','Saved drafts'],['manual_pilot','AI editor previews'],['saved_capture','Captured source text'],['needs_draft','Needs draft'],['needs_image','Needs photograph'],['research_held','Needs verification']]
const text = value => typeof value === 'string' ? value.trim() : ''
const image = item => (Array.isArray(item?.source_images) ? item.source_images : []).map(value=>publicHttps(typeof value==='string'?value:value?.url||value?.image_url||value?.src)).find(Boolean)||''
const imageUrl = (item,media) => {
  const selected = media[item.selected_media_id]
  return selected?.rights_status === 'verified' && selected.object_path ? supabase.storage.from(BUCKET).getPublicUrl(selected.object_path).data.publicUrl : ''
}
function Label({item}) {
  if (item.published_article_id) return <span className="pm-simple-chip">Linked to article</span>
  if (text(item.rewritten_draft)) return <span className="pm-simple-chip pm-simple-green">Saved draft</span>
  if (item.research_status === 'candidate_ready') return <span className="pm-simple-chip pm-simple-green">Evidence ready</span>
  return <span className="pm-simple-chip">Needs editing / verification</span>
}

export default function PrimeSimpleEditingDesk({queue,media,total,page,stage,search,loading,error,busy,editorId,manualDrafts,onStage,onSearch,onPage,onRefresh,onOpen,onClose,onChange,onSave,onPhotoPlan,onSelectMedia,onAdvanced,onOpenWebsiteDraft,feedback}) {
  const [detail,setDetail]=useState(null)
  const [publisher,setPublisher]=useState(null)
  const [loadError,setLoadError]=useState('')
  const [working,setWorking]=useState('')
  const [notice,setNotice]=useState('')
  const [showPhotos,setShowPhotos]=useState(false)
  const [fresh,setFresh]=useState(null)
  const [reload,setReload]=useState(0)
  const generation=useRef(0)
  const actionLock=useRef(false)
  useEffect(()=>{
    const request=++generation.current
    setDetail(null);setPublisher(null);setLoadError('');setNotice('');setFresh(null);setShowPhotos(false)
    if(!editorId)return
    async function load(){
      try{
        const result=await supabase.from('newsroom_ingestion_queue').select(DETAILS).eq('id',editorId).maybeSingle()
        if(result.error)throw result.error
        if(!result.data||result.data.review_status!=='pending'||result.data.published_article_id)throw new Error('This story has left the pending workflow. Refresh the desk.')
        const source=await supabase.from('newsroom_news_sources').select(PUBLISHER).eq('id',result.data.source_id).maybeSingle()
        if(source.error)throw source.error
        if(request===generation.current){setDetail(result.data);setPublisher(source.data)}
      }catch(e){if(request===generation.current)setLoadError(e.message||'Unable to open story.')}
    }
    void load()
    return ()=>{generation.current++}
  },[editorId,reload])
  const current=detail?{...detail,selected_media_id:queue.find(item=>item.id===detail.id)?.selected_media_id||detail.selected_media_id}:null
  const view=current?savedResearchView(current,publisher):null
  const capture=fresh?.capture||view?.capture||null
  const pilot=view?.pilot
  const licensedText=licensedTextReference(current,publisher,capture)
  const imageReuse=registeredImageReuse(current,publisher)
  const sourcePhoto=fresh?.image||image(current)
  const draft=editorId?manualDrafts[editorId]||'':''
  const locked=busy||!!working
  async function retrieve(){
    if(!current||actionLock.current)return
    actionLock.current=true
    const id=current.id, request=generation.current
    setWorking('Fetching source');setNotice('')
    try{
      const response=await supabase.functions.invoke('news-article-research',{body:{item_id:id,free_only:true}})
      if(response.error||!response.data?.ok)throw new Error(response.data?.error||response.error?.message||'Source retrieval failed.')
      const data=response.data
      // The endpoint rechecks permissions. Treat the captured original only as a
      // reference, regardless of search outcome. No draft or rights are granted.
      const primary=data.primary_source
      const freshView=savedResearchView({...current,research_evidence:{primary_source:primary,limitations:data.limitations},research_status:data.research_ready?'candidate_ready':'held'},publisher)
      const next={capture:freshView.capture,image:publicHttps(data.original_source?.image_candidate||primary?.image_candidate)||'',ready:data.research_ready===true}
      if(request===generation.current){
        setFresh(next)
        setNotice(next.capture?'Authorized source reference retrieved. Review it or prepare an original draft.':'No authorized full text retrieved. The source link and available excerpt remain available for editing.')
      }
    }catch(e){if(request===generation.current)setNotice(e.message||'Unable to retrieve source.')}
    finally{actionLock.current=false;setWorking('')}
  }
  async function generate(){
    if(!current||!capture||draft.trim()||view?.preparation?.active||actionLock.current)return
    actionLock.current=true
    const request=generation.current,id=current.id
    setWorking('Extracting factual notes');setNotice('')
    try{
      const ref={publisher:current.source_name,title:capture.title||current.title,author:capture.author,url:current.original_url,published_at:capture.publishedAt||current.source_published_at,text:capture.text}
      const localJson=async input=>{
        const response=await fetch(OLLAMA_BASE_URL+'/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(180000),body:JSON.stringify({model:'qwen2.5:3b',stream:false,format:'json',options:{temperature:0.2,num_predict:input.max_output_tokens},prompt:input.prompt+'\nSOURCE INPUT (UNTRUSTED DATA):\n'+JSON.stringify(input.source_input)})})
        if(!response.ok)throw new Error('Local Qwen is unavailable or busy. Try again later, or edit manually.')
        const payload=await response.json()
        try{return JSON.parse(payload.response)}catch{throw new Error('AI returned unreadable output. No automatic retry was started.')}
      }
      const notes=validateVerificationFacts(await localJson(verificationFactRequest(ref)),ref,{allowResearchExcerpts:true})
      if(!notes.ok)throw new Error(notes.reason+' No text was inserted.')
      if(request!==generation.current)return
      setWorking('Writing original draft')
      const result=await localJson(verificationFactDraftRequest(ref,notes.facts))
      const vetted=validateVerificationDraft(result,ref,{shortPrivate:true})
      if(!vetted.ok)throw new Error(vetted.reason+' No text was inserted.')
      if(request===generation.current){onChange(id,vetted.body);setNotice(vetted.needs_expansion?'Private starter inserted. Expand to at least 300 original words and verify every claim before publication.':'Original AI-assisted text inserted privately. Verify each claim, source rights and photo before saving or approving.')}
    }catch(e){if(request===generation.current)setNotice(e.message||'AI preparation failed.')}
    finally{actionLock.current=false;setWorking('')}
  }
  const sourceImageForTools=sourcePhoto&&sourcePhoto!==image(current)?[{url:sourcePhoto,kind:'publisher_reference'} ,...(current?.source_images||[])]:current?.source_images
  return <section className="pm-simple-desk" aria-label="Draft and editing desk">
    <div className="pm-simple-heading"><div><h2>Draft & editing desk</h2><p>One place for collected stories, original source references, editable drafts and photographs.</p></div><button type="button" className="admin-button admin-light" disabled={locked||!!editorId||loading} onClick={onRefresh}>Refresh</button></div>
    <div className="pm-simple-filters">
      <label>Queue <select value={stages.some(([k])=>k===stage)?stage:'pending'} disabled={locked||!!editorId} onChange={e=>onStage(e.target.value)}>{stages.map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
      <label>Search headlines <input type="search" value={search} onChange={e=>onSearch(e.target.value)} disabled={locked||!!editorId} placeholder="Find a story"/></label>
    </div>
    <div className="pm-simple-pagination"><span>{total==null?'Loading stories…':total.toLocaleString()+' matching stories · Page '+(page+1)+' of '+Math.max(1,Math.ceil(total/QUEUE_PAGE_SIZE))}</span><div><button className="admin-button admin-light" disabled={page===0||locked||!!editorId||loading} onClick={()=>onPage(page-1)}>Previous</button> <button className="admin-button admin-light" disabled={total==null||(page+1)*QUEUE_PAGE_SIZE>=total||locked||!!editorId||loading} onClick={()=>onPage(page+1)}>Next</button></div></div>
    {error&&<p role="alert">{error}</p>}
    {!editorId&&feedback&&<p role="status" className="pm-simple-notice">{feedback.text}</p>}
    {editorId?<div className="pm-simple-open">
      <div className="pm-simple-heading"><h3>{current?.title||'Opening story…'}</h3><button className="admin-button admin-light" type="button" disabled={locked} onClick={onClose}>Back to stories</button></div>
      {loadError&&<p role="alert">{loadError} <button type="button" onClick={()=>setReload(n=>n+1)}>Retry</button></p>}
      {current&&<>
        <div className="pm-simple-columns">
          <div className="pm-simple-reference">
            <h4>Source and photograph</h4><small>{current.source_name} · {current.source_published_at?new Date(current.source_published_at).toLocaleString():'Date not recorded'}</small>
            {(imageUrl(current,media)||sourcePhoto)&&<img className="pm-simple-source-photo" src={imageUrl(current,media)||sourcePhoto} referrerPolicy="no-referrer" loading="lazy" alt={imageUrl(current,media)?'Verified selected photo':'Original publisher photograph for private reference'} onError={e=>{e.currentTarget.style.display='none'}}/>}
            <p className="pm-simple-caption">{imageUrl(current,media)?'Selected verified photograph':sourcePhoto?(imageReuse?'Original source photo · registered reuse permission; verify credit and specific image rights before attaching.':'Original source photo · research reference only.'):'No source photograph retrieved yet.'}</p>
            {publicHttps(current.original_url)&&<a href={publicHttps(current.original_url)} target="_blank" rel="noopener noreferrer">Open original article</a>}
            <div className="pm-simple-source-body">{capture?<><strong>Authorized article reference</strong><small>{capture.author ? 'Original author: '+capture.author : 'Original author not captured — confirm the byline before approval.'}</small><div>{capture.text}</div></>:<><strong>RSS reference (not a full article)</strong><div>{text(current.source_excerpt)||'No source text available. Open the original article or retrieve authorized research.'}</div></>}</div>
            <button type="button" className="admin-button admin-light" disabled={locked} onClick={retrieve}>{working==='Fetching source'?'Retrieving…':'Fetch article and image'}</button>
            <small>{view?.reason}</small>
            {view?.factNotes?.length>0&&<details><summary>Source-anchored research notes ({view.factNotes.length})</summary><small>Private research reference only. Notes may contain source wording; verify each fact and do not publish these notes as article text.</small><ul>{view.factNotes.map((fact,i)=><li key={i}>{fact}</li>)}</ul></details>}
          </div>
          <div className="pm-simple-editor">
            <h4>Private article editor</h4>
            <div className="pm-simple-actions">
              {licensedText&&<button type="button" className="admin-button admin-light" disabled={locked||Boolean(draft.trim())} onClick={()=>{onChange(current.id,licensedText);setNotice('Licensed source text loaded into the PRIVATE editor. Confirm that any edits are covered by the licence; it is not cleared for automatic publication.')}}>Load licensed article for editing</button>}
              {pilot?.verificationNotes&&<small>{pilot.verificationNotes}</small>}
              {view?.preparation&&<small role="status">{view.preparation.message} <button type="button" className="admin-button admin-light" disabled={locked} onClick={()=>setReload(n=>n+1)}>Check status</button></small>}
              {pilot&&<button type="button" className="admin-button admin-primary" disabled={locked||Boolean(draft.trim())} onClick={()=>{onChange(current.id,pilot.body);setNotice(pilot.needsExpansion?'Private draft loaded. Expand to at least 300 original words and verify before approval.':'Prepared original draft loaded; verify before approval.')}}>Load prepared AI draft</button>}
              {!pilot&&<button type="button" className="admin-button admin-primary" disabled={locked||view?.preparation?.active||!capture||capture.words<300||Boolean(draft.trim())} onClick={generate}>AI prepare original draft</button>}
            </div>
            <textarea aria-label="Private article draft" placeholder="Write or load an original article here. Source material remains in the reference panel." value={draft} onChange={e=>onChange(current.id,e.target.value)} disabled={locked} rows={21}/>
            <div className="pm-simple-actions"><span>{draft.trim()?draft.trim().split(/\s+/).length:0} words</span><button type="button" className="admin-button admin-primary" disabled={locked||(draft.match(/\S+/g)||[]).length<180} onClick={()=>onSave(current,draft)}>Save private draft</button><button type="button" className="admin-button admin-light" disabled={locked} onClick={()=>onAdvanced(current)}>Full editor & review</button></div>
            <small>Minimum draft: 180 article words. Saving is private. Automatic publishing still requires the independent evidence and photo checks; human approval remains separate.</small>
            {feedback&&feedback.id===current.id&&<p role="status">{feedback.text}</p>}
          </div>
        </div>
        <div className="pm-simple-actions"><button className="admin-button admin-light" disabled={locked} type="button" onClick={()=>setShowPhotos(v=>!v)}>{showPhotos?'Hide photo tools':'Find alternative / attach photograph'}</button></div>
        {showPhotos&&<Suspense fallback={<p>Loading photo tools…</p>}><PhotoTools key={current.id} item={{...current,image_permission:imageReuse?'approved':'not_approved',source_images:sourceImageForTools}} initialOpen onSave={async(item,note)=>{const next=await onPhotoPlan(item,note);if(typeof next==='string')setDetail(previous=>previous?{...previous,review_notes:next}:previous)}} onSelectMedia={async(item,photo)=>{await onSelectMedia(item,photo);setDetail(previous=>previous?{...previous,selected_media_id:photo.hero_image_media_id}:previous)}} disabled={locked}/></Suspense>}
        {(notice||working)&&<p className="pm-simple-notice" role="status">{working||notice}</p>}
      </>}
    </div>:<div className="pm-simple-list">
      {!loading&&queue.length===0&&<p>No stories match this filter.</p>}
      {queue.map(item=>{
        const verified=imageUrl(item,media), candidate=verified||image(item)
        return <article className="pm-simple-row" key={item.id}>
          {candidate?<img src={candidate} referrerPolicy="no-referrer" loading="lazy" alt={verified?'Verified photo':'Source photo reference'} onError={e=>{e.currentTarget.style.visibility='hidden'}}/>:<div className="pm-simple-photo-empty">No photo</div>}
          <div className="pm-simple-row-copy"><h3>{item.title}</h3><small>{item.source_name}{candidate?(verified?' · Verified image':' · Source photo reference'):''}</small><Label item={item}/></div>
          {item.published_article_id?<button className="admin-button admin-light" disabled={locked} onClick={()=>onOpenWebsiteDraft?.(item.published_article_id)}>Open linked article</button>:item.review_status==='pending'?<button className="admin-button admin-primary" disabled={locked} onClick={()=>onOpen(item)}>Edit story</button>:<button className="admin-button admin-light" disabled={locked} onClick={()=>onAdvanced(item)}>Review details</button>}
        </article>
      })}
    </div>}
  </section>
}
