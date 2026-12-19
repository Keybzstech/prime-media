import { createElement as h, useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { ARTICLE_FIELDS, REVIEW_FIELDS, blankReview, buildEditorialReview, articlePhotoPatch } from './primeImportedReviewPolicy.mjs'

const descriptions = {
  facts_checked: 'I verified the claims in this saved article and its context.',
  rights_checked: 'I confirmed that the article is original or is an authorised use.',
  attribution_checked: 'I checked the original source references and appropriate attribution.',
  image_checked: 'I checked the selected photograph, relevance and permission to publish.'
}
const box = {display:'grid',gap:10,padding:14,border:'1px solid #cbd5e1',borderRadius:10,background:'#fff'}
const input = {width:'100%',padding:8,border:'1px solid #cbd5e1',borderRadius:6}
const button = (text, props) => h('button',{type:'button',className:'admin-button admin-primary',...props},text)
const field = (label, value, onChange, area=false, maxLength=500) => h('label',{style:{display:'grid',gap:4,fontSize:13}},label,
  h(area?'textarea':'input',{value:value||'',onChange:e=>onChange(e.target.value),style:input,maxLength,...(area?{rows:4}:{type:'text'})}))
const check = (label, checked, onChange) => h('label',{style:{display:'flex',gap:8,alignItems:'start',fontSize:13}},
  h('input',{type:'checkbox',checked:Boolean(checked),onChange:e=>onChange(e.target.checked)}),label)
function fail(result, message) {
  if(result.error) throw result.error
  if(!result.data) throw new Error(message)
  return result.data
}
async function loadContext(articleId) {
  const [ar,qr]=await Promise.all([
    supabase.from('articles').select(ARTICLE_FIELDS).eq('id',articleId).maybeSingle(),
    supabase.from('newsroom_ingestion_queue').select('id,original_url,source_name').eq('published_article_id',articleId).limit(2)
  ])
  const article=fail(ar,'Article is no longer available.')
  const queues=fail(qr,'Could not identify the source queue.')
  if(!queues.length) return null
  if(queues.length!==1) throw new Error('Multiple source records are linked. An administrator must resolve the duplicate.')
  const queue=queues[0]
  const wr=await supabase.from('newsroom_editorial_work').select('*').eq('queue_id',queue.id).maybeSingle()
  if(wr.error) throw wr.error
  return {article,queue,work:wr.data||null}
}
async function readiness(workId){
  const {data,error}=await supabase.functions.invoke('news-editorial-draft',{body:{action:'check_readiness',work_id:workId}})
  if(error) throw error
  if(data?.ok!==true || typeof data.ready!=='boolean') throw new Error(data?.error || 'Readiness response unavailable.')
  return data
}
export default function PrimeImportedReview({articleId,disabled=false}) {
  const [context,setContext]=useState(undefined),[values,setValues]=useState(null),[report,setReport]=useState(null)
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('')
  const patch=(key,value)=>setValues(prev=>({...prev,[key]:value}))
  useEffect(()=>{
    let active=true
    setContext(undefined);setValues(null);setReport(null);setError('');setMessage('')
    loadContext(articleId).then(async result=>{
      if(!active)return
      setContext(result)
      if(!result || result.article.status!=='draft') return
      setValues(blankReview(result.article,result.work))
      if(result.work) {
        try {const data=await readiness(result.work.id); if(active)setReport(data)}
        catch(e){if(active)setError(e.message||'Could not retrieve readiness.')}
      }
    }).catch(e=>{if(active){setError(e.message||'Could not open manual verification.');setContext(false)}})
    return()=>{active=false}
  },[articleId])
  async function save(){
    if(!context || !values || busy || disabled)return
    setBusy(true);setMessage('');setError('');setReport(null)
    try {
      const payload=buildEditorialReview(context.article,context.queue,context.work,values)
      if(!window.confirm('Record these editorial attestations for the selected photograph and saved article? This does not publish anything.'))return
      const current=await loadContext(articleId)
      if(!current || current.article.status!=='draft' || current.article.updated_at!==context.article.updated_at ||
        current.queue.id!==context.queue.id || (current.work?.id||null)!==(context.work?.id||null) ||
        (current.work?.revision||null)!==(context.work?.revision||null)) throw new Error('The draft or verification changed. Close the panel and reopen it before saving.')
      const photoPatch=articlePhotoPatch(current.article,values)
      let article=current.article
      if(Object.entries(photoPatch).some(([key,value])=>(article[key]??null)!==value)){
        const ar=await supabase.from('articles').update(photoPatch).eq('id',articleId).eq('status','draft').eq('updated_at',article.updated_at).select(ARTICLE_FIELDS).maybeSingle()
        article=fail(ar,'The article changed during saving. No review was approved.')
      }
      let work
      if(current.work){
        work=fail(await supabase.from('newsroom_editorial_work').update(payload).eq('id',current.work.id).eq('revision',current.work.revision).select('*').maybeSingle(),'Verification was changed concurrently.')
      } else {
        work=fail(await supabase.from('newsroom_editorial_work').insert({...payload,editorial_source_mode:'research'}).select('*').single(),'Could not create the detailed review.')
      }
      setContext({article,queue:current.queue,work})
      const first=await readiness(work.id);setReport(first)
      if(!first.ready){setMessage('Verification saved privately. Resolve the remaining server checks shown below.');return}
      // Recheck the actual article before promoting the exact reviewed work version.
      const fresh=await loadContext(articleId)
      if(!fresh || fresh.article.updated_at!==article.updated_at || fresh.work?.revision!==work.revision) throw new Error('The article or verification changed. Reopen the panel before completing review.')
      const done=fail(await supabase.from('newsroom_editorial_work').update({editorial_status:'ready_for_publication'}).eq('id',work.id).eq('revision',work.revision).eq('editorial_status','editing').select('*').maybeSingle(),'Could not confirm the current verification.')
      setContext({article,queue:current.queue,work:done})
      const final=await readiness(done.id);setReport(final)
      setMessage(final.ready && final.editorial_status==='ready_for_publication'?'Detailed review is ready. Use the normal Approve Version and Publish Now controls. No article was published by this action.':'Verification saved; inspect the remaining checks.')
    }catch(e){setError(e.message||'Verification could not be saved. Reopen the panel to refresh current values.')}
    finally{setBusy(false)}
  }
  if(context===null || context?.article?.status==='published')return null
  if(context===undefined)return h('p',{role:'status'},'Checking imported-article verification…')
  if(!context || !values)return error?h('p',{role:'alert'},error):null
  const photo=context.article.hero_image
  const issues=Array.isArray(report?.issues)?report.issues:[]
  return h('section',{style:box,'aria-label':'Imported article publication verification'},
    h('h4',{style:{margin:0}},'Publication verification'),
    h('p',{style:{margin:0,fontSize:13}},'Complete the detailed imported-article checks here. Photographer credit is optional only when your permission or licence does not require it. These records stay private; publication still uses the normal approval controls.'),
    /^https:\/\//i.test(context.queue.original_url||'') ? h('a',{href:context.queue.original_url,target:'_blank',rel:'noopener noreferrer'},'Open original source (private review)') : h('p',null,'Original source URL requires review.'),
    ...(context.work?.source_citations||[]).filter(x=>x?.url&&/^https:\/\//i.test(x.url)).map((x,i)=>h('a',{key:i,href:x.url,target:'_blank',rel:'noopener noreferrer',style:{fontSize:13}},x.publisher||x.url)),
    photo?h('img',{src:photo,alt:values.alt||'Selected photograph',style:{width:220,maxWidth:'100%',maxHeight:150,objectFit:'contain'}}):h('p',null,'Select and save a photograph in Articles first.'),
    h('fieldset',{disabled:busy||disabled,style:{border:0,padding:0,margin:0,display:'grid',gap:8}},
      field('Image alternative text',values.alt,v=>patch('alt',v),false,500),
      field('Photographer credit (optional when not required)',values.credit,v=>patch('credit',v)),
      check('I confirm that ownership or written permission/licence allows publication without a separate photographer credit.',values.noCredit,v=>patch('noCredit',v)),
      field('Image licence or permission (private record)',values.permission,v=>patch('permission',v),true,1000),
      field('Evidence and editorial verification notes (private)',values.notes,v=>patch('notes',v),true,10000),
      ...REVIEW_FIELDS.map(key=>h('div',{key},check(descriptions[key],values[key],v=>patch(key,v)))),
      check('Show on the public website after authorised publication.',values.showOnPublication,v=>patch('showOnPublication',v)),
      button(busy?'Saving verification…':'Save publication verification',{onClick:save,disabled:busy||disabled})),
    report?h('div',{role:'status'},h('strong',null,report.ready?'Detailed content checks passed.':'Remaining checks'),...issues.map((x,i)=>h('p',{key:i,style:{margin:'4px 0',fontSize:13}},x.message||x.field))):null,
    message?h('p',{role:'status',style:{color:'#166534'}},message):null,
    error?h('p',{role:'alert',style:{color:'#991b1b'}},error):null)
}
