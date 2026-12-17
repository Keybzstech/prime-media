import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
export default function PrimeClaimReview({ articleId }) {
  const [rows,setRows]=useState([]), [history,setHistory]=useState([]), [text,setText]=useState(''), [evidence,setEvidence]=useState(''), [status,setStatus]=useState('unresolved'), [editing,setEditing]=useState(null), [busy,setBusy]=useState(false), [error,setError]=useState('')
  async function load(){
    setError(''); const [a,b]=await Promise.all([supabase.from('newsroom_editorial_claim_reviews').select('*').eq('article_id',String(articleId)).order('updated_at',{ascending:false}),supabase.from('newsroom_editorial_claim_review_audit').select('*').eq('article_id',String(articleId)).order('changed_at',{ascending:false}).limit(50)])
    if(a.error||b.error){setError((a.error||b.error).message);return} setRows(a.data||[]);setHistory(b.data||[])
  }
  useEffect(()=>{load()},[articleId])
  async function save(e){e.preventDefault();setBusy(true);setError('');try{
    const {data,error}=await supabase.auth.getUser(); if(error||!data.user) throw new Error('Sign in again.')
    const payload={article_id:String(articleId),claim_id:editing||crypto.randomUUID(),claim_text:text.trim(),status,evidence_matches:evidence.trim()?[{note:evidence.trim()}]:[],updated_by:data.user.id}
    const result=await supabase.from('newsroom_editorial_claim_reviews').upsert(payload,{onConflict:'article_id,claim_id'}).select('id').single();if(result.error)throw result.error
    setEditing(null);setText('');setEvidence('');setStatus('unresolved');await load()
  }catch(e){setError(e.message)}finally{setBusy(false)}}
  return <section className="admin-panel prime-claim-panel"><h4>Persistent claim verification</h4><p>Review notes are annotations, not publication approval. Changes are recorded by the database.</p>{error&&<p role="alert">{error}</p>}
  <form onSubmit={save} style={{display:'grid',gap:8}}><label>Claim<textarea required maxLength={12000} value={text} onChange={e=>setText(e.target.value)}/></label><label>Evidence / source reference<textarea value={evidence} onChange={e=>setEvidence(e.target.value)}/></label><label>Decision<select value={status} onChange={e=>setStatus(e.target.value)}>{['unresolved','verified','disputed'].map(x=><option key={x}>{x}</option>)}</select></label><button className="admin-button" disabled={busy||!text.trim()}>{busy?'Saving…':editing?'Update claim':'Save claim'}</button></form>
  {rows.map(r=><div key={r.id} style={{padding:8,borderBottom:'1px solid #ddd'}}><strong>{r.status}</strong> — {r.claim_text} <button type="button" className="admin-button" disabled={busy} onClick={()=>{setEditing(r.claim_id);setText(r.claim_text);setStatus(r.status);setEvidence((r.evidence_matches||[]).map(x=>x.note||JSON.stringify(x)).join('\n'))}}>Edit</button></div>)}
  <details><summary>Decision history (latest 50)</summary>{history.map(r=><p key={r.id}>{new Date(r.changed_at).toLocaleString()} · {r.new_status} · {r.claim_text} · {r.changed_by}</p>)}</details></section>
}
