import { canExtractResearchText, plainText, evidenceWordCount } from './researchEligibility.mjs'
// No network or credentials in these pure helpers. Discovery leads are never evidence.
const stop = new Set('the a an and in of on for at to from by with as is are was were be been has have had this that said says will after before over under into kenya kenyans news'.split(' '))
const terms = value => [...new Set((String(value || '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(t=>!stop.has(t)))];
export function discoveryQuery(title) { return terms(title).slice(0,6).join(' ').slice(0,140) }
function safeUrl(value) { try { const u=new URL(value); if(u.protocol!=='https:' || u.username || u.password || u.port || !u.hostname.includes('.') || /^[0-9.]+$/.test(u.hostname) || /\.(local|internal|localhost|invalid)$/.test(u.hostname)) return null; u.hash=''; return u } catch {return null} }
const multi = new Set('co.ke or.ke go.ke ac.ke co.uk org.uk gov.uk ac.uk com.au net.au org.au co.nz org.nz co.ug com.ug go.ug co.tz or.tz co.za org.za com.ng com.gh com.in co.in'.split(' '));
function domain(u) {const a=u.hostname.toLowerCase().replace(/^www\./,'').split('.');return a.slice(multi.has(a.slice(-2).join('.'))?-3:-2).join('.')}
export function filterDiscoveryLeads(rows,title,original,eventTime) {
 const wanted=terms(title),seen=new Set(),out=[], orig=safeUrl(original);
 if(wanted.length<2 || !Number.isFinite(eventTime))return out;
 for(const row of rows || []) {
  const u=safeUrl(row?.url), date=Date.parse(row?.published_at || '');
  if(!u || !Number.isFinite(date) || Math.abs(date-eventTime)>3*86400000 || (orig && domain(u)===domain(orig)) || seen.has(u.href))continue;
  const headline=String(row.title || '').slice(0,350), found=new Set(terms(headline));
  const overlap=wanted.filter(t=>found.has(t)).length;
  if(overlap<2 || overlap/Math.min(wanted.length,8)<0.5)continue;
  seen.add(u.href);out.push({provider:String(row.provider || '').slice(0,40),title:headline,url:u.href,published_at:new Date(date).toISOString(),kind:'discovery_only'});
  if(out.length>=12)break;
 }
 return out;
}
export function selectResearchEvidence(sources, original) {
 const orig=safeUrl(original); if(!orig || !Array.isArray(sources))return [];
 const domains=new Set(),urls=new Set(),texts=[], selected=[];
 for(const s of sources) {
  const u=safeUrl(s?.url), text=plainText(s?.text);
  if(!u || domain(u)===domain(orig) || domains.has(domain(u)) || urls.has(u.href) || !['approved_rss_excerpt','authorized_article_text'].includes(s.evidence_type) || !s.source_id || !text || evidenceWordCount(text)<25)continue;
  const a=new Set(terms(text)); if(texts.some(b=>{let overlap=0;for(const x of a)if(b.has(x))overlap++;return a.size>=8&&b.size>=8&&overlap/Math.min(a.size,b.size)>=0.82}))continue;
  domains.add(domain(u));urls.add(u.href);texts.push(a);selected.push({...s,text});
 }
 return selected;
}

export function rssEvidenceReady(sources, original) {
 const selected=selectResearchEvidence(sources,original);
 return selected.length>=2 && selected.reduce((n,s)=>n+evidenceWordCount(s.text),0)>=300;
}
// Direct article links only. Google aggregator redirects are never resolved.
export function authorizedDiscoveryTargets(leads, sources, original) {
 const orig=safeUrl(original), seen=new Set(), result=[];
 for(const lead of leads || []) {
  const u=safeUrl(lead.url); if(!u || !orig || domain(u)===domain(orig) || u.hostname==='news.google.com')continue;
  const source=(sources || []).find(s=>{const h=safeUrl(s.source_homepage);return s.enabled===true && s.usage_permission==='approved' && h && h.hostname.replace(/^www\./,'')===u.hostname.replace(/^www\./,'') && s.source_type==='rss' && canExtractResearchText(s);});
  if(!source || seen.has(domain(u)))continue;
  seen.add(domain(u));result.push({lead,source,url:u.href});if(result.length>=4)break;
 }
 return result;
}
