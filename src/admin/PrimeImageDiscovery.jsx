import {newsPhotoQueries} from '../../supabase/functions/_shared/photoQueryPlan.mjs'
import {useState,useRef,useEffect} from 'react'
import PrimeMediaLibrary from './PrimeMediaLibrary.jsx'
import {rankWeb} from './PrimeMediaLibrary.mjs'
import {supabase} from '../supabaseClient'
import {imageQuery,searchImages,searchOpenverse,combineCandidates,externalCandidate,publicHttps,imageNote,searchLinks} from './PrimeImageDiscovery.mjs'
const blank={title:'',url:'',page:'',author:'',kind:'by',version:'4.0',width:'',height:''}
import {scorePhotoRelevance,verifiedLicense} from '../../supabase/functions/_shared/scheduledPhotoDiscovery.mjs'
const EMPTY_CANDIDATES=[]
function fetchedSourceImages(item){
 const raw=Array.isArray(item?.source_images)?item.source_images:[]
 return raw.slice(0,8).flatMap((entry,index)=>{
  const value=typeof entry==='string'?{url:entry}:entry||{}
  const url=publicHttps(value.url||value.src||value.image_url||'')
  if(!url)return []
  const title=String(value.title||value.description||`Photograph from ${item.source_name||'original source'}`).replace(/\s+/g,' ').trim().slice(0,300)
  return [{
   id:`source-${item.id}-${index}`,
   queueId:item.id,
   title,
   description:String(value.description||item.title||title).slice(0,500),
   url,
   thumb:publicHttps(value.thumb||value.thumbnail||url)||url,
   page:publicHttps(value.page||value.source_page||item.original_url),
   author:String(value.author||value.credit||item.attribution_text||item.source_name||'').trim(),
   licence:'Publisher source — rights not verified',
   provider:'Original article',
   usable:String(item.image_permission||'').trim().toLowerCase()==='approved',
   rightsBasis:'publisher_source_unverified'
  }]
 })
}
export default function PrimeImageDiscovery({item,onSave,onSelectMedia,disabled,recoveryMode=false,initialCandidates=EMPTY_CANDIDATES,autoAttachSaved=false,initialOpen=false}){
 const [query,setQuery]=useState(imageQuery(item.title,[item.summary,item.source_name,item.category,item.location,Array.isArray(item.tags)?item.tags.join(' '):item.tags].filter(Boolean).join(' '))),[rows,setRows]=useState(()=>Array.isArray(item?.photo_discovery?.leads)?item.photo_discovery.leads:[]),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[selected,setSelected]=useState(null),[context,setContext]=useState(''),[saving,setSaving]=useState(false),[providers,setProviders]=useState({commons:true,openverse:true,tavily:false}),[manual,setManual]=useState(blank),[webRows,setWebRows]=useState([])
 const [previews,setPreviews]=useState({}),[dimensions,setDimensions]=useState({}),[previewErrors,setPreviewErrors]=useState({})
 const lock=useRef(false), blocked=busy||saving||disabled
 const sourceCandidates=fetchedSourceImages(item)
 const discoverySignature=JSON.stringify(item?.photo_discovery?.leads || [])
 const candidateSignature=JSON.stringify(initialCandidates)
 const itemId=item?.id
 useEffect(()=>{
  setSelected(null)
  setQuery(newsPhotoQueries(item)[0] || '')
 },[itemId])
 useEffect(()=>{
  const persisted=(Array.isArray(initialCandidates)?initialCandidates:[]).map(row=>({
   id:String(row.provider_id||row.id),
   candidateRecordId:row.id,
   title:row.title||'Untitled photograph',
   description:row.description||row.title||'',
   url:row.image_url,
   thumb:row.thumbnail_url||row.image_url,
   page:row.source_page,
   author:row.creator||'',
   licence:row.licence||'',
   licenceUrl:row.licence_url||'',
   width:Number(row.width)||0,
   height:Number(row.height)||0,
   provider:row.provider||'Image provider',
   usable:true,
   score:Number(row.relevance_score)||0
  })).filter(row=>publicHttps(row.url)&&publicHttps(row.page))
  setRows(persisted.length?persisted:(Array.isArray(item?.photo_discovery?.leads)?item.photo_discovery.leads:[]))
 },[itemId,discoverySignature,candidateSignature])
 const savedAutoAttempt = useRef(new Set())

 useEffect(() => {
   if (
     !autoAttachSaved ||
     recoveryMode ||
     blocked ||
     lock.current ||
     selected ||
     item.review_status !== 'pending' ||
     item.published_article_id ||
     item.selected_media_id
   ) return

   const leads = Array.isArray(item.photo_discovery?.leads)
     ? item.photo_discovery.leads
     : []

   const original = new Set(
     fetchedSourceImages(item).map(image => image.url)
   )

   const ranked = leads.filter(candidate =>
     candidate.usable === true &&
     ['Wikimedia Commons','Openverse'].includes(candidate.provider) &&
     publicHttps(candidate.url) &&
     publicHttps(candidate.page) &&
     !original.has(candidate.url) &&
     verifiedLicense(candidate.licence,candidate.licenceUrl) &&
     Number(candidate.width) >= 1200 &&
     Number(candidate.height) >= 400 &&
     scorePhotoRelevance(
       item,candidate.title,candidate.description
     ) >= 18
   ).sort((a,b) =>
     scorePhotoRelevance(item,b.title,b.description) -
     scorePhotoRelevance(item,a.title,a.description)
   )

   if (!ranked.length) return

   const best = ranked[0]

   const key = 'prime-auto-photo:' + item.id + ':' + best.id

   if (savedAutoAttempt.current.has(key)) return

   try {
     if (sessionStorage.getItem(key)) return
     sessionStorage.setItem(key,'attempted')
   } catch {}

   savedAutoAttempt.current.add(key)

   setContext('File / illustrative photograph')

   setSelected({
     ...best,
     autoAttach: true,
     autoToken: key + ':' + Date.now()
   })

   setMessage(
     'Automatically verifying and importing the scheduled photograph candidate.'
   )
 }, [
   autoAttachSaved,
   recoveryMode,
   blocked,
   selected,
   item.id,
   item.review_status,
   item.selected_media_id,
   item.published_article_id,
   item.photo_discovery
 ])

 function select(c){setSelected(c);setContext('')}
 async function search(){if(lock.current||disabled)return;const q=query.trim();if(q.length<3){setMessage('Enter a short subject or location.');return}lock.current=true;setBusy(true);setRows([]);setWebRows([]);setPreviews({});setDimensions({});setPreviewErrors({});select(null);setMessage('Searching selected providers…');try{
  const jobs=[];if(providers.commons)jobs.push(['Commons',()=>searchImages(q,undefined,item)]);if(providers.openverse)jobs.push(['Openverse',()=>searchOpenverse(q,undefined,item)]);if(providers.tavily)jobs.push(['Tavily',async()=>{const {data,error}=await supabase.functions.invoke('news-image-search',{body:{query:q}});if(error||!data?.ok)throw Error(data?.error||error?.message||'Image search function unavailable');if(data.provider_status==='not_configured')return [];return (data.images||[]).filter(c=>publicHttps(c.url)).map(c=>({...c,url:publicHttps(c.url),page:publicHttps(c.page)}))}]);
  if(!jobs.length){setMessage('Select at least one automated provider or open a direct search link.');return}
  const results=await Promise.allSettled(jobs.map(([,run])=>run()));const good=[],status=[];results.forEach((r,i)=>{const name=jobs[i][0];if(r.status==='fulfilled'){status.push(`${name}: ${r.value.length} result(s)${name==='Tavily'&&!r.value.length?' (optional provider unavailable or no matches)':''}`);if(name==='Tavily')setWebRows(r.value);else good.push(r.value.map(c=>({...c,provider:c.provider||(name==='Commons'?'Wikimedia Commons':name)})));}else status.push(`${name}: ${r.reason?.message||'request failed'}`)});const merged=combineCandidates(good);setRows(merged);setMessage(status.join(' · ')+((merged.length||results.some((r,i)=>jobs[i][0]==='Tavily'&&r.status==='fulfilled'&&r.value.length))?' — Inspect original licences and context.':' — Try a shorter query or direct search links.'))
 }catch(e){setMessage(e.message)}finally{lock.current=false;setBusy(false)}}
 async function save(){if(lock.current||disabled||!context||!selected?.usable)return;lock.current=true;setSaving(true);try{await onSave(item,imageNote(selected,context));setMessage('Photo plan saved to private review notes. No image attached or published.')}catch(e){setMessage(e.message)}finally{lock.current=false;setSaving(false)}}
 async function findBestPhoto(){
  if(lock.current || blocked || recoveryMode ||
     item.review_status !== 'pending' ||
     item.published_article_id || item.selected_media_id) return

  lock.current = true
  setBusy(true)
  setSelected(null)

  try {

   const queries = newsPhotoQueries({...item, vision_description:item.photo_discovery?.vision?.description || ''}, query)

   const original = new Set(sourceCandidates.map(c => c.url))

   const rank = candidates => candidates.filter(c =>
     c.usable === true &&
     !original.has(c.url) &&
     ['Wikimedia Commons','Openverse'].includes(c.provider) &&
     publicHttps(c.url) &&
     publicHttps(c.page) &&
     verifiedLicense(c.licence,c.licenceUrl) &&
     Number(c.width) >= 1200 &&
     Number(c.height) >= 400 &&
     scorePhotoRelevance(item,c.title,c.description) >= 18
   ).sort((a,b) =>
     scorePhotoRelevance(item,b.title,b.description) -
     scorePhotoRelevance(item,a.title,a.description)
   )

   let collected = [...rows]
   let matches = rank(collected)
   let available = ['commons','openverse']
   const outcomes = []

   for(const q of queries){

    if(matches.length || !available.length) break

    setMessage('Searching: ' + q)

    const active = [...available]

    const results = await Promise.allSettled(
      active.map(provider =>
        provider === 'commons'
          ? searchImages(q,undefined,item)
          : searchOpenverse(q,undefined,item)
      )
    )

    results.forEach((result,index)=>{
      const provider = active[index]

      if(result.status === 'fulfilled'){
        collected.push(...result.value)
        outcomes.push(provider + ': ' + result.value.length + ' matches')
      } else {
        available = available.filter(p => p !== provider)
        outcomes.push(provider + ': ' + (result.reason?.message || 'Unavailable'))
      }
    })

    collected = combineCandidates([collected])
    setRows(collected)
    matches = rank(collected)
   }

   if(matches.length){
     setSelected({
       ...matches[0],
       autoAttach:true,
       autoToken:String(Date.now())
     })

     setMessage('Relevant photograph found. Verifying and importing...')
     return
   }

   const fallback = sourceCandidates.find(c =>
     c.usable && c.url && c.page
   )

   if(fallback){
     setSelected(fallback)
     setMessage('Alternative search unsuccessful. Authorized original photograph selected for review and import.')
     return
   }

   setMessage(
     'No eligible replacement found. Original image remains an editorial reference. ' +
     outcomes.join(' | ')
   )

  }catch(error){
    setMessage(error.message)
  }finally{
    lock.current=false
    setBusy(false)
  }
 }
 async function attachMedia(photo, provenance = {}) {
  if (lock.current) {
    throw new Error('Another image operation is in progress. Please wait.')
  }

  if (disabled) {
    throw new Error('Image attachment is disabled. Refresh and retry.')
  }

  if (!onSelectMedia) {
    throw new Error('Newsroom attachment handler is unavailable.')
  }

  if (!photo?.hero_image_media_id) {
    throw new Error('Imported photograph has no media-library ID.')
  }

  lock.current = true
  setSaving(true)

  try {
    await onSelectMedia(item, {...photo, candidate_record_id:provenance.candidateRecordId||null,automatic_photo:provenance.automatic===true})

    setMessage(
      `${recoveryMode ? 'Photograph linked to published article' : 'Photograph linked to queue'}. Media ID: ${photo.hero_image_media_id}`
    )
  } catch (e) {
    const message = e?.message || 'Could not attach photograph.'
    setMessage(message)

    // Pass the actual failure back to the media importer.
    throw new Error(message)
  } finally {
    lock.current = false
    setSaving(false)
  }
} function prepareManual(){try{select(externalCandidate(manual));setMessage('External candidate ready. Review the source, licence, credit and relevance before importing.')}catch(e){setMessage(e.message)}}
 return <details open={initialOpen || undefined} style={{border:'1px solid #93c5fd',borderRadius:10,padding:12}}><summary style={{fontWeight:700,cursor:'pointer'}}>Phase 17D.3 · Multi-source news photograph discovery</summary>
 <p>Search Commons and Openverse in the dashboard, or open Google Images, Pinterest and other providers. Use short subject keywords. Search results are not evidence of image rights or event date.</p>
 {!recoveryMode&&item.review_status==='pending'&&!item.published_article_id&&!item.selected_media_id&&
 <button type="button" className="admin-button admin-primary" disabled={blocked} onClick={findBestPhoto}>
 {busy?'Finding photograph...':'Find and attach photograph'}
 </button>}
 {sourceCandidates.length>0&&<section style={{margin:'12px 0',padding:12,border:'1px solid #cbd5e1',borderRadius:8}}>
  <h4 style={{margin:'0 0 6px'}}>Photographs already fetched from this article ({sourceCandidates.length})</h4>
  <p style={{fontSize:12,margin:'0 0 10px',color:'#475569'}}>These photographs were discovered in the original publisher feed. Their presence in a public feed does not make them public domain. They can only be imported when the publisher image-reuse permission is explicitly approved. Prefer verified public-domain or eligible openly licensed alternatives.</p>
  <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:10}}>
   {sourceCandidates.map(c=><article key={c.id} style={{border:'1px solid #dbe2ea',borderRadius:8,padding:8,display:'grid',gap:6}}>
    <img src={c.thumb} alt={c.description||c.title} loading="lazy" referrerPolicy="no-referrer" style={{width:'100%',height:135,objectFit:'contain',background:'#f1f5f9'}}/>
    <strong style={{fontSize:13}}>{c.title}</strong>
    <small>Publisher source · rights not verified</small>
    <a href={c.url} target="_blank" rel="noopener noreferrer">Inspect original photograph</a>

<button
 type="button"
 className="admin-button admin-light"
 onClick={async()=>{
  try{
   await navigator.clipboard.writeText(c.url)
   setMessage('Image URL copied. Open Google Images and paste the URL into Search by image.')
  }catch{
   setMessage('Open the original photograph and copy its URL manually.')
  }
 }}>
 Copy image URL
</button>

<a
 href="https://images.google.com/"
 target="_blank"
 rel="noopener noreferrer"
 className="admin-button admin-light">
 Reverse image search
</a>
    <button type="button" className="admin-button admin-light" disabled={!c.usable||blocked} onClick={()=>select(c)}>{selected?.id===c.id?'Selected':c.usable?'Select authorised photograph':'Reuse not authorised'}</button>
   </article>)}
  </div>

 </section>}
 <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><input aria-label="Photo search keywords" value={query} onChange={e=>setQuery(e.target.value)} disabled={blocked} style={{flex:1,minWidth:160,padding:8}}/><button type="button" className="admin-button admin-primary" disabled={blocked} onClick={search}>{busy?'Searching…':'Search selected image providers'}</button></div>
 <div style={{display:'flex',gap:14,flexWrap:'wrap',marginTop:10}}>{[['commons','Wikimedia Commons'],['openverse','Openverse'],['tavily','Tavily web images (optional backend; uses credits)']].map(([k,label])=><label key={k}><input type="checkbox" checked={providers[k]} disabled={blocked} onChange={e=>setProviders(p=>({...p,[k]:e.target.checked}))}/> {label}</label>)}</div>
 <p><strong>Direct online search (opens a new tab)</strong></p><div style={{display:'flex',gap:14,flexWrap:'wrap'}}>{searchLinks(query).map(([label,url])=><a key={label} href={url} target="_blank" rel="noopener noreferrer">{label}</a>)}{publicHttps(item.original_url)&&<a href={publicHttps(item.original_url)} target="_blank" rel="noopener noreferrer">Original news publisher</a>}</div>
 <p role="status" style={{overflowWrap:'anywhere'}}>{message}</p><div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:12}}>{rows.map(c=><div key={c.id} style={{border:'1px solid #cbd5e1',borderRadius:8,padding:8,overflowWrap:'anywhere'}}>{c.thumb&&<img src={c.thumb} alt={c.title} loading="lazy" referrerPolicy="no-referrer" style={{width:'100%',height:145,objectFit:'contain'}}/>}<strong>{c.title}</strong><p>{c.provider} · {c.width&&c.height?`${c.width} × ${c.height}`:'Dimensions unknown'} · {c.width>=1200?'High resolution':'Below target or unknown'}<br/>{c.licence||'Licence unknown'}<br/>{c.author||'Credit unknown'}<br/>{c.date||'Capture date unknown'}</p><a href={c.page} target="_blank" rel="noopener noreferrer">Inspect source and licence</a><br/><a href={c.url} target="_blank" rel="noopener noreferrer">Original image</a><br/><button type="button" className="admin-button admin-light" disabled={!c.usable||blocked} onClick={()=>select(c)}>{selected?.id===c.id?'Selected':'Select for import / photo plan'}</button>{!c.usable&&<small> Metadata insufficient for selection.</small>}</div>)}</div>
 {webRows.length>0&&<div><h4>Tavily web discoveries — research only</h4><p>Preview individual candidates to inspect their served dimensions. Opening previews contacts the third-party image host; no download to our storage or licence verification occurs. Dimensions may describe a thumbnail, not the original. Images remain research only.</p><div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:12}}>{rankWeb(webRows,dimensions).map(c=>{const d=dimensions[c.url];return <article key={c.url} style={{border:'1px solid #cbd5e1',borderRadius:8,padding:10,overflowWrap:'anywhere'}}>{previews[c.url]&&!previewErrors[c.url]?<img src={c.url} alt="Unverified web photograph candidate" loading="lazy" referrerPolicy="no-referrer" style={{width:'100%',height:160,objectFit:'contain'}} onLoad={e=>{const {naturalWidth:width,naturalHeight:height}=e.currentTarget;setDimensions(p=>({...p,[c.url]:{width,height}}))}} onError={()=>setPreviewErrors(p=>({...p,[c.url]:true}))}/>:<button type="button" className="admin-button admin-light" onClick={()=>{setPreviews(p=>({...p,[c.url]:true}));setPreviewErrors(p=>({...p,[c.url]:false}))}}>{previewErrors[c.url]?'Preview unavailable — retry':'Preview web image'}</button>}<p><strong>{c.description||'Web image'}</strong></p><p>{d?`${d.width} × ${d.height} served pixels · ${d.width>=1200?'Meets width target':'Below target'} · ${d.width>=d.height?'Landscape or square':'Portrait'}`:'Dimensions unknown'} · Licence unverified</p><a href={c.url} target="_blank" rel="noopener noreferrer">Inspect image</a>{c.page&&<> · <a href={c.page} target="_blank" rel="noopener noreferrer">Source page</a></>}<p><button type="button" className="admin-button admin-light" disabled={blocked} onClick={()=>{setManual({...blank,url:c.url,page:c.page||''});select(null)}}>Copy URLs into external form</button></p></article>})}</div></div>}
 <details style={{marginTop:12,padding:10,border:'1px solid #cbd5e1',borderRadius:8}}><summary style={{cursor:'pointer',fontWeight:700}}>Add a verified external photograph (Google, Pinterest or another source)</summary><p>Visit the original creator's page, not just the search result or pin. Only supported Creative Commons / public-domain licences can be imported through this form. Other permissions require your existing manual upload and attribution workflow.</p><div style={{display:'grid',gap:8}}>{[['title','Image title'],['url','Direct HTTPS original image URL'],['page','Original creator / publisher file page URL'],['author','Photographer / credit'],['width','Original width (pixels)'],['height','Original height (pixels)']].map(([k,label])=><label key={k}>{label}<input style={{display:'block',width:'100%'}} value={manual[k]} disabled={blocked} onChange={e=>setManual(p=>({...p,[k]:e.target.value}))}/></label>)}<label>Licence verified on source page <select value={manual.kind} disabled={blocked} onChange={e=>setManual(p=>({...p,kind:e.target.value}))}><option value="by">CC BY</option><option value="by-sa">CC BY-SA</option><option value="cc0">CC0</option><option value="pdm">Public domain mark</option></select></label>{['by','by-sa'].includes(manual.kind)&&<label>Licence version <select value={manual.version} disabled={blocked} onChange={e=>setManual(p=>({...p,version:e.target.value}))}>{['4.0','3.0','2.5','2.0','1.0'].map(v=><option key={v}>{v}</option>)}</select></label>}<button type="button" className="admin-button admin-light" disabled={blocked} onClick={prepareManual}>Prepare external photo candidate</button></div></details>
 {selected&&<div style={{marginTop:12}}><strong>Selected: {selected.title}</strong><p><a href={selected.page} target="_blank" rel="noopener noreferrer">Open original source</a> · <a href={selected.url} target="_blank" rel="noopener noreferrer">Inspect original image</a> · {selected.licence} · {selected.author}</p>{recoveryMode
 ? <p><small>Before importing, confirm that the photograph accurately depicts the person, place or event in this published story. Only provider-verified public-domain or supported Creative Commons images can be attached through this recovery workflow.</small></p>
 : selected.rightsBasis==='publisher_source_unverified'
 ? <p><small>Rights status is unverified. You can import this real publisher photograph into the draft workflow; importing does not grant reuse rights or approve publication. The media bucket is public, so use only where your editorial policy permits.</small></p>
 : <><label>Image context <select value={context} disabled={blocked} onChange={e=>setContext(e.target.value)}><option value="">Choose image context</option><option>Event photograph</option><option>File / illustrative photograph</option></select></label><button type="button" className="admin-button admin-primary" disabled={!context||blocked} onClick={save}>{saving?'Saving…':'Save private photo plan'}</button><p><small>This saves an editorial photo plan only. It does not attach or publish the image.</small></p></>}</div>}<div style={{marginTop:14,padding:12,border:"1px solid #93c5fd",borderRadius:8}}>
  <strong>{recoveryMode ? 'Attach a photograph to this published article' : 'Attach a photograph to this queue item'}</strong>
  <p>{recoveryMode ? 'The verified image is linked through a separate media record. Article text, publication status, content hash and existing approvals are not changed.' : 'Register or select a photograph. Its media-library ID will be saved against this queue record. Rights metadata is retained separately from attachment.'}</p>
  {item.selected_media_id&&<p>Currently selected media ID: {item.selected_media_id}</p>}
  <PrimeMediaLibrary
    onSelect={attachMedia}
    disabled={blocked}
    selectLabel={recoveryMode ? "Attach to this published article" : "Attach to this queue item"}
    candidate={selected ? {...selected, queueId: recoveryMode ? null : item.id} : null}
    verifiedOnly={recoveryMode}
    initialSearch={item.title}
  />
</div></details>
}
