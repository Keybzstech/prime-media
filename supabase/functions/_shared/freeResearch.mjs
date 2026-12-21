import { approvedResearchPublisher, canExtractResearchText, plainText, evidenceWordCount } from './researchEligibility.mjs'
// No network or credentials in these pure helpers. Discovery leads are never evidence.
const stop = new Set('the a an and in of on for at to from by with as is are was were be been has have had this that said says will after before over under into kenya kenyans news'.split(' '))
const terms = value => [...new Set((String(value || '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(t=>!stop.has(t)))];
export function discoveryQuery(title) { return terms(title).slice(0,6).join(' ').slice(0,140) }
function safeUrl(value) { try { const u=new URL(value); if(u.protocol!=='https:' || u.username || u.password || u.port || !u.hostname.includes('.') || /^[0-9.]+$/.test(u.hostname) || /\.(local|internal|localhost|invalid)$/.test(u.hostname)) return null; u.hash=''; return u } catch {return null} }
const multi = new Set('co.ke or.ke go.ke ac.ke co.uk org.uk gov.uk ac.uk com.au net.au org.au co.nz org.nz co.ug com.ug go.ug co.tz or.tz co.za org.za com.ng com.gh com.in co.in'.split(' '));
function domain(u) {const a=u.hostname.toLowerCase().replace(/^www\./,'').split('.');return a.slice(multi.has(a.slice(-2).join('.'))?-3:-2).join('.')}
// Independence grouping is deliberately separate from transport host checks.
export function independentPublisherKey(host) {
 const raw=String(host||'').toLowerCase().replace(/^www\./,'');
 let root; try { root=domain(new URL('https://'+raw)) } catch { return '' }
 if(['rfi.fr','france24.com','francemediasmonde.com'].includes(root))return 'francemediasmonde.com';
 if(['bbc.co.uk','bbc.com','bbci.co.uk'].includes(root))return 'bbc.com';
 return root;
}
const independence=u=>independentPublisherKey(u.hostname);
// The verified BBC-owned feed host is an explicit feed-only alias; never broaden article extraction.
export function approvedFeedHost(rawFeed,rawHomepage) {
 const feed=safeUrl(rawFeed),home=safeUrl(rawHomepage); if(!feed||!home)return false;
 return domain(feed)===domain(home) || (home.hostname.replace(/^www\./,'')==='bbc.co.uk' && feed.hostname==='feeds.bbci.co.uk' && /^\/news\/world\/africa\/rss\.xml$/.test(feed.pathname));
}
export function filterDiscoveryLeads(rows,title,original,eventTime) {
 const wanted=terms(title),seen=new Set(),out=[], orig=safeUrl(original);
 if(wanted.length<2 || !Number.isFinite(eventTime))return out;
 for(const row of rows || []) {
  const u=safeUrl(row?.url), date=Date.parse(row?.published_at || '');
  // An undated result is only a lead; the publisher must supply the date before evidence is accepted.
  if(!u || (Number.isFinite(date) && Math.abs(date-eventTime)>3*86400000) || (orig && independence(u)===independence(orig)) || seen.has(u.href))continue;
  const headline=String(row.title || '').slice(0,350), found=new Set(terms(headline));
  const overlap=wanted.filter(t=>found.has(t)).length;
  // Metadata leads may be broader; registered-feed and evidence gates below remain strict.
  if(overlap<2 || overlap/Math.min(wanted.length,8)<0.25)continue;
  seen.add(u.href);out.push({provider:String(row.provider || '').slice(0,40),title:headline,url:u.href,published_at:Number.isFinite(date)?new Date(date).toISOString():'',kind:'discovery_only'});
  if(out.length>=12)break;
 }
 return out;
}
// A paid/basic search should look for sources that can actually supply authorized
// evidence, rather than spend credits on unrelated or restricted sites.
export function tavilySearchHosts(sources, original, originalSourceId, existing=[]) {
 const orig=safeUrl(original); if(!orig)return [];
 const covered=new Set((existing||[]).map(s=>safeUrl(s.url)).filter(Boolean).map(independence));
 const hosts=[];
 // Search all enabled, approved RSS publishers as metadata leads. A later step
 // may use only the registered publisher feed excerpt unless full-text extraction
 // has separately documented permission. Search results themselves are never evidence.
 for(const s of sources||[]) {
  const u=safeUrl(s.source_homepage);
  if(!u || s.id===originalSourceId || s.enabled!==true || s.usage_permission!=='approved' ||
     s.rights_status==='revoked' || s.source_type!=='rss' ||
     independence(u)===independence(orig) || covered.has(independence(u)))continue;
  const host=u.hostname.toLowerCase().replace(/^www\./,'');
  if(!hosts.includes(host))hosts.push(host);
  if(hosts.length>=30)break;
 }
 return hosts;
}
export function tavilySearchRequest(title, excerpt, hosts, eventTime, now=Date.now()) {
 const headline=plainText(title).slice(0,260);
 if(terms(headline).length<2 || !Array.isArray(hosts) || hosts.length===0 || !Number.isFinite(eventTime) || eventTime>now)return null;
 // Basic search is optimized for focused queries. Use context only for short titles.
 const context=terms(headline).length<=5?terms(excerpt).filter(term=>!terms(headline).includes(term)).slice(0,3).join(' '):'';
 // Date-aware search avoids spending the entire result budget on unrelated older articles.
 const day=ms=>new Date(ms).toISOString().slice(0,10);
 const start=day(eventTime-3*86400000);
 const end=day(Math.min(now,eventTime+3*86400000)+86400000);
 return {query:[discoveryQuery(headline),context].filter(Boolean).join(' '),search_depth:'basic',topic:'news',max_results:12,
  start_date:start,end_date:end,include_domains:hosts,include_published_date:true,include_answer:false,include_raw_content:false,include_images:false,auto_parameters:false};
}
// Only title, direct URL, provider date and provider identity survive discovery.
// A provider summary is never stored or used to satisfy the evidence gate.
export function tavilyPublisherLeads(results, hosts, title, original, eventTime) {
 const allowed=new Set(hosts),grouped=new Map(),seen=new Set();
 for(const r of Array.isArray(results)?results:[]) {
  const u=safeUrl(r?.url);
  if(!u || !sourceResearchUrlAllowed(u.href) || !allowed.has(u.hostname.toLowerCase().replace(/^www\./,'')) || seen.has(u.href))continue;
  const selected=filterDiscoveryLeads([{provider:'tavily',title:r.title,url:u.href,published_at:r.published_date}],title,original,eventTime);
  if(!selected.length)continue;
  seen.add(u.href);
  const publisher=independence(u);
  if(!grouped.has(publisher))grouped.set(publisher,[]);
  if(grouped.get(publisher).length<2)grouped.get(publisher).push(selected[0]);
 }
 // Round-robin lets a second publisher compete before a first publisher's second result.
 const groups=[...grouped.values()];
 return [...groups.map(g=>g[0]),...groups.filter(g=>g.length>1).map(g=>g[1])].slice(0,12);
}
// Short summaries are permissible leads ONLY for a publisher whose full-text extraction
// has already been explicitly authorized. They must not count as source evidence.
export function mayExamineArticleCandidate(source, excerpt) {
 return approvedResearchPublisher(source) && (canExtractResearchText(source) || evidenceWordCount(excerpt) >= 25);
}
export function evidenceCandidatePriority(source) { return canExtractResearchText(source) ? 1 : 0; }

// First normalize admissible evidence without discarding same-publisher alternatives.
// The final registry assessment must reject unauthorized candidates before deduplicating.
export function rankResearchEvidence(sources, original) {
 const orig=safeUrl(original); if(!orig || !Array.isArray(sources))return [];
 const candidates=[];
 for(const s of sources) {
  const u=safeUrl(s?.url), text=plainText(s?.text);
  if(!u || !sourceResearchUrlAllowed(u.href) || (requiresArticleLicense(u.href) && s?.evidence_type!=='authorized_article_text') || independence(u)===independence(orig) || !['approved_rss_excerpt','authorized_article_text'].includes(s?.evidence_type) || !s.source_id || evidenceWordCount(text)<25)continue;
  candidates.push({...s,text});
 }
 // Retain the richest eligible text first; authorized article type breaks ties.
 return candidates.sort((a,b)=>evidenceWordCount(b.text)-evidenceWordCount(a.text) || Number(b.evidence_type==='authorized_article_text')-Number(a.evidence_type==='authorized_article_text'));
}
export function selectResearchEvidence(sources, original) {
 const domains=new Set(),urls=new Set(),texts=[], selected=[];
 for(const s of rankResearchEvidence(sources,original)) {
  const u=safeUrl(s.url),text=s.text;
  if(!u || domains.has(independence(u)) || urls.has(u.href))continue;
  const a=new Set(terms(text)); if(texts.some(b=>{let overlap=0;for(const x of a)if(b.has(x))overlap++;return a.size>=8&&b.size>=8&&overlap/Math.min(a.size,b.size)>=0.82}))continue;
  domains.add(independence(u));urls.add(u.href);texts.push(a);selected.push({...s,text});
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
  const u=safeUrl(lead.url); if(!u || !orig || !sourceResearchUrlAllowed(u.href) || independence(u)===independence(orig) || u.hostname==='news.google.com')continue;
  const source=(sources || []).find(s=>{const h=safeUrl(s.source_homepage);return s.enabled===true && s.usage_permission==='approved' && h && h.hostname.replace(/^www\./,'')===u.hostname.replace(/^www\./,'') && s.source_type==='rss' && canExtractResearchText(s);});
  if(!source || seen.has(independence(u)))continue;
  seen.add(independence(u));result.push({lead,source,url:u.href});if(result.length>=4)break;
 }
 return result;
}

// Only actual SciDev news reports enter automated evidence selection. Opinion, sponsored,
// feature and other paths remain for human review; unrelated publishers keep existing rules.
export function isMongabayArticle(raw) {
 const u=safeUrl(raw);return Boolean(u && u.hostname.toLowerCase().replace(/^www\./,'')==='news.mongabay.com');
}
export function is360InfoArticle(raw) { const u=safeUrl(raw);return Boolean(u&&u.hostname.replace(/^www\./,'')==='360info.org'); }
export function requiresArticleLicense(raw) {
 const u=safeUrl(raw);return Boolean(u && (u.hostname.toLowerCase().replace(/^www\./,'')==='scidev.net' || isMongabayArticle(raw) || is360InfoArticle(raw)));
}
export function mongabayArticleAllowed(section, byline, rightsUrl, articleText, articleClass='') {
 const rights=safeUrl(rightsUrl);
 if (!rights || rights.hostname!=='news.mongabay.com' || rights.pathname.replace(/\/$/,'')!=='/copyright/creative-commons') return false;
 if (String(section||'').trim().toLowerCase()!=='environmental news' || !String(byline||'').trim()) return false;
 if (/(?:category|topic)-(?:commentary|opinion|sponsored|advertorial|partner-content)\b/i.test(articleClass)) return false;
 // Fail closed for recognizable third-party/limited license notices. This is a
 // conservative automatic screen, not a substitute for editorial rights review.
 return !/(?:all rights reserved|non[- ]commercial(?: use| purposes)? only|CC BY-NC|creativecommons\.org\/licenses\/by-nc|originally published (?:by|in|on)|republished (?:from|with permission|under)|reprinted (?:from|with permission)|sponsored content|paid partnership)/i.test(String(articleText||''));
}
export function sourceResearchUrlAllowed(raw) {
 const u=safeUrl(raw);if(!u)return false;
 if (is360InfoArticle(u.href)) return /^\/[a-z0-9]+(?:-[a-z0-9]+)+\/?$/i.test(u.pathname);
 if (isMongabayArticle(u.href)) return /^\/20\d{2}\/(?:0[1-9]|1[0-2])\/[a-z0-9][a-z0-9-]+\/?$/i.test(u.pathname);
 return !requiresArticleLicense(u.href) || /^\/(?:global|sub-saharan-africa)\/news\/[^/]+\/?$/i.test(u.pathname);
}
export function hasSciDevArticleLicense(value) {
 const text=plainText(value).toLowerCase();
 return /republish this article/.test(text) && /creative commons attribution licen[cs]e/.test(text) && /credit our authors/.test(text) && /credit scidev\.net/.test(text) && !/(?:not licensed|not permitted|all rights reserved|no derivatives|non[- ]commercial)/.test(text);
}
// Use only publication dates from structured Article/WebPage records bound to the same URL.
// Updated/modified dates are deliberately excluded; malformed/unrelated JSON is ignored.
export function structuredPublicationDate(scripts, pageUrl) {
 const identity=raw=>{const u=safeUrl(raw);return u?u.hostname.toLowerCase().replace(/^www\./,'')+u.pathname.replace(/\/$/,''):''};
 const expected=identity(pageUrl);if(!expected)return '';
 const dates=[];
 for(const script of (Array.isArray(scripts)?scripts:[]).slice(0,12)) {
  if(typeof script!=='string'||script.length>300000)continue;
  let doc;try{doc=JSON.parse(script)}catch{continue}
  const stack=[doc];let seen=0;
  while(stack.length && seen++<300){const value=stack.pop();if(!value||typeof value!=='object')continue;
   if(Array.isArray(value)){stack.push(...value.slice(0,100));continue}
   if(Array.isArray(value['@graph']))stack.push(...value['@graph'].slice(0,100));
   const types=Array.isArray(value['@type'])?value['@type']:[value['@type']];
   if(!types.some(t=>['Article','NewsArticle','ReportageNewsArticle','WebPage'].includes(t)))continue;
   const refs=[value.url,value['@id'],typeof value.mainEntityOfPage==='string'?value.mainEntityOfPage:value.mainEntityOfPage?.['@id']];
   if(!refs.some(ref=>identity(ref)===expected))continue;
   const date=value.datePublished;
   if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(date)||!Number.isFinite(Date.parse(date)))continue;
   dates.push({date:new Date(Date.parse(date)).toISOString(),priority:types.some(t=>t!=='WebPage')?0:1});
  }
 }
 dates.sort((a,b)=>a.priority-b.priority);return dates[0]?.date || '';
}




// Keep up to two distinct eligible links per full-text-authorized group so
// an inaccessible/invalid first page cannot suppress a valid second page.
// Never increase distinct publishers or grant any rights.
export function groupResearchMatches(matches, maxPublishers=5) {
 const groups=new Map(),seen=new Set();
 for(const candidate of matches||[]) {
  const url=String(candidate?.story?.url||'');
  if(!candidate?.domain||!url||seen.has(url))continue;
  if(!groups.has(candidate.domain)) {
   if(groups.size>=maxPublishers)continue;
   groups.set(candidate.domain,[]);
  }
  const list=groups.get(candidate.domain);
  const cap=list.some(x=>canExtractResearchText(x.source))||canExtractResearchText(candidate.source)?2:1;
  if(list.length>=cap)continue;
  list.push(candidate);seen.add(url);
 }
 return [...groups.values()];
}

// 360info's explicit CC BY 4.0 article notice, canonical URL and visible
// named author are required. The registry is private research only.
export function info360ArticleAllowed({canonical,author,notice,license,bodyText}) {
 const u=safeUrl(license);
 if(!is360InfoArticle(canonical)||!String(author||'').trim()||!u||u.hostname!=='creativecommons.org'||u.pathname.replace(/\/$/,'')!=='/licenses/by/4.0')return false;
 if(!/originally published under creative commons by 360info/i.test(plainText(notice)))return false;
 return !/(?:all rights reserved|non[- ]commercial(?: use| purposes)? only|CC BY-NC|CC BY-ND|originally published (?:by|in|on)|republished (?:from|with permission|under)|reprinted (?:from|with permission)|sponsored content|paid partnership)/i.test(String(bodyText||''));
}

// Only previously accepted, same-item, dated references from the strict research
// endpoint are eligible for retention. This is not publication authorization:
// the caller still applies the current registry, title and independence checks.
export function retainedResearchEvidence(previous, item, now = Date.now()) {
 const origin=safeUrl(item?.original_url), saved=safeUrl(previous?.original_url);
 const event=Date.parse(item?.source_published_at || '');
 if(!origin || !saved || origin.href!==saved.href || !Number.isFinite(event) ||
    now-event>72*3600000 || event>now || previous?.ok!==true ||
    !['34-strict-corroboration-source-photo-reference','35-strict-corroboration-retained-evidence'].includes(previous.function_version) ||
    !Array.isArray(previous.sources))return [];
 return rankResearchEvidence(previous.sources.slice(0,20),origin.href).filter(source=>{
   const date=Date.parse(source.published_at || '');
   return source.source_id!==item.source_id && Number.isFinite(date) && date<=now &&
          Math.abs(date-event)<=3*86400000 && typeof source.title==='string';
 }).slice(0,12);
}


// Reuse only the exact, recent, server-captured body of an already matched
// publisher article. The caller must still perform the current headline/date,
// duplication and strict independence checks. Never infer publication rights.
export function recentPrimaryResearchPage(row, source, articleUrl, now=Date.now()) {
 const page=safeUrl(articleUrl), queued=safeUrl(row?.original_url), home=safeUrl(source?.source_homepage);
 const packet=row?.research_evidence, primary=packet?.primary_source, saved=safeUrl(primary?.url);
 if(!page || !queued || !home || !saved || page.href!==queued.href || page.href!==saved.href ||
    page.hostname.replace(/^www\./,'')!==home.hostname.replace(/^www\./,'') ||
    !sourceResearchUrlAllowed(page.href) || requiresArticleLicense(page.href) ||
    !canExtractResearchText(source,now) || source?.source_type!=='rss' ||
    (source.rights_expires_at!=null && !(Date.parse(source.rights_expires_at)>now)) ||
    row?.source_id!==source.id || row.review_status==='rejected' ||
    packet?.ok!==true || primary?.source_id!==source.id ||
    primary.evidence_type!=='authorized_primary_article_text' ||
    primary.capture_status!=='visible_body_captured' || primary.metadata_version!==1 ||
    !['34-strict-corroboration-source-photo-reference','35-strict-corroboration-retained-evidence'].includes(packet.function_version))return null;
 if((packet.limitations||[]).some(note=>/individual article as restricted|not authori[sz]ed for (?:full|research)|permission revoked|rights revoked/i.test(String(note))))return null;
 const captured=Date.parse(primary.retrieved_at||''), published=Date.parse(primary.published_at||''), feed=Date.parse(row.source_published_at||'');
 const paragraphs=Number(primary.paragraph_count), complete=Number(primary.captured_paragraphs);
 const text=String(primary.text||'').trim();
 if(!Number.isFinite(captured) || captured>now || now-captured>6*3600000 ||
    !Number.isFinite(published) || published>now || !Number.isFinite(feed) || Math.abs(published-feed)>3*86400000 ||
    !Number.isInteger(paragraphs) || paragraphs<1 || complete!==paragraphs ||
    evidenceWordCount(text)<95 || text.length<500 || text.length>40000 || !String(primary.title||'').trim())return null;
 return {title:primary.title,author:primary.author||'',published_at:primary.published_at,cleaned:text,
   words:evidenceWordCount(text),capture_status:primary.capture_status,paragraph_count:paragraphs,captured_paragraphs:complete};
}
