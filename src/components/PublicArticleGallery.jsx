import {useEffect,useState} from 'react'
import {supabase} from '../supabaseClient'
export default function PublicArticleGallery({articleId}) {
 const [photos,setPhotos]=useState([])
 useEffect(()=>{
  setPhotos([])
  if(!supabase||!articleId)return
  let active=true
  supabase.rpc('prime_media_public_article_gallery',{p_article_id:articleId}).then(({data,error})=>{if(active&&!error)setPhotos(Array.isArray(data)?data.slice(0,3):[])}).catch(()=>{})
  return()=>{active=false}
 },[articleId])
 if(!photos.length)return null
 return <section className="article-gallery" aria-label="Additional article photographs">{photos.map(photo=><figure key={photo.id}><img src={supabase.storage.from('news-images').getPublicUrl(photo.object_path).data.publicUrl} alt={photo.alt_text} loading="lazy" decoding="async"/><figcaption>{photo.caption} · Photo: {photo.credit} · {photo.licence}{photo.licence_url&&<span> · {photo.licence_url}</span>}</figcaption></figure>)}</section>
}
