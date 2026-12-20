// RSS metadata is accepted only from the exact registered article publisher.
const field=v=>v&&typeof v==='object'&&!Array.isArray(v)?String(v['#text']??''):String(v??'');
function https(raw,base) {try{const u=base?new URL(String(raw||''),base):new URL(String(raw||''));if(u.protocol!=='https:'||u.username||u.password||u.port||!u.hostname.includes('.')||/^[0-9.]+$/.test(u.hostname)||/\.(?:local|internal|localhost|invalid)$/.test(u.hostname))return null;u.hash='';return u}catch{return null}}
const host=u=>u.hostname.toLowerCase().replace(/^www\./,'');
export function resolveRegisteredArticle(raw,homepage) {
 const home=https(homepage);
 if(!home||typeof raw!=='string'||!raw.trim()||raw.trim().startsWith('#')) return null;
 const article=https(raw.trim(),home);
 return article&&host(article)===host(home)?article.href:null;
}
export function publisherFeedExcerpt(item) {
 return field(item?.description??item?.summary).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,' ').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,' ').replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi,' ').replace(/\s+/g,' ').trim().slice(0,1800);
}
export function feedPublicationTimestamp(item) {
 const raw=field(item?.pubDate??item?.published).trim();
 return raw?Date.parse(raw):NaN;
}

// A longer explicit publisher summary can replace the same truncated RSS
// metadata, never a different/edited story or a provider-generated summary.
export function shouldRefreshFeedExcerpt(previous,next) {
 const old=String(previous??'').trim(),fresh=String(next??'').trim();
 if(!fresh||fresh.length<=old.length+20)return false;
 const normalize=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 return !old||normalize(fresh).startsWith(normalize(old).replace(/\s+$/,''));
}
