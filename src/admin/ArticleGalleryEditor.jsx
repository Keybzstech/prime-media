import {useEffect,useState} from 'react'
import {supabase} from '../supabaseClient'
import {gallerySnapshot,galleryValidation,GALLERY_FIELDS} from '../lib/articleGallery.mjs'

export default function ArticleGalleryEditor({form,setForm,disabled}) {
 const value=Array.isArray(form.gallery)?form.gallery:[]
 const [rows,setRows]=useState([]),[query,setQuery]=useState(''),[error,setError]=useState(''),[loading,setLoading]=useState(false)
 useEffect(()=>{
  if(!value.length)return
  let done=false
  const timer=setTimeout(async()=>{
   setLoading(true);setError('')
   let request=supabase.from('newsroom_verified_media').select('title,'+GALLERY_FIELDS.join(',')).eq('rights_status','verified').order('created_at',{ascending:false}).limit(50)
   if(query.trim())request=request.ilike('title',`%${query.trim()}%`)
   const {data,error}=await request
   if(!done){setRows(data||[]);setError(error?.message||'');setLoading(false)}
  },200)
  return()=>{done=true;clearTimeout(timer)}
 },[query,value.length])
 const update=gallery=>setForm(current=>({...current,gallery}))
 const issue=galleryValidation(value,form.hero_image_media_id)
 return <section style={{marginTop:18,borderTop:'1px solid #cbd5e1',paddingTop:14}}>
  <h4>Article photographs</h4>
  <label>Total photographs (including featured image)
   <select disabled={disabled} value={value.length+1} onChange={event=>update(Array.from({length:Number(event.target.value)-1},(_,i)=>value[i]||null))}>
    {[1,2,3,4].map(n=><option key={n} value={n}>{n} {n===1?'image':'images'}</option>)}
   </select>
  </label>
  {!!value.length&&<><p>Choose distinct registered photographs. Captions, credit and licence are saved with the editorial approval; the server rechecks current rights.</p><label>Search verified images<input value={query} onChange={event=>setQuery(event.target.value)} disabled={disabled}/></label>{loading&&<p role="status">Loading verified photos…</p>}{error&&<p role="alert">{error}</p>}
   {value.map((item,i)=><div key={i} style={{margin:'12px 0'}}><label>Additional photograph {i+1}<select disabled={disabled||loading} value={item?.id||''} onChange={event=>update(value.map((existing,index)=>index===i?(rows.find(row=>row.id===event.target.value)?gallerySnapshot(rows.find(row=>row.id===event.target.value)):null):existing))}>
    <option value="">Choose a photograph</option>{item&&!rows.some(row=>row.id===item.id)&&<option value={item.id}>{item.caption}</option>}{rows.map(row=><option key={row.id} value={row.id} disabled={row.id===form.hero_image_media_id||value.some((other,j)=>j!==i&&other?.id===row.id)}>{row.title||row.caption}</option>)}
   </select></label>{item&&<div><img src={supabase.storage.from('news-images').getPublicUrl(item.object_path).data.publicUrl} alt={item.alt_text} style={{maxWidth:220,maxHeight:140,objectFit:'contain'}}/><p>{item.caption} · {item.credit} · {item.licence}</p></div>}</div>)}
   {issue&&<p role="alert">{issue}</p>}</>}
 </section>
}
