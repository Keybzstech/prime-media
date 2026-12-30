// Extract only the visible editorial body of an already authorized article.
// No hidden JSON-LD body, paywall bypass, login or cross-host redirect.
export const ARTICLE_BODY_LIMIT = 40000
const BLOCKS = 'p,h2,h3,h4,blockquote,li'
const NOISE = /^(?:also read|read more|related stories|advertisement|subscribe (?:now|to)|share this(?: article)?|sign up for our newsletter|republish this article)(?:\b|:)/i
const norm = value => String(value || '').replace(/\s+/g,' ').trim()
const words = value => norm(value).split(/\s+/).filter(Boolean).length

export function collectArticleBody(root, limit = ARTICLE_BODY_LIMIT) {
  if (!root) return {cleaned:'',words:0,paragraph_count:0,captured_paragraphs:0,truncated:false}
  const seen = new Set(), paragraphs = []
  for (const el of root.querySelectorAll(BLOCKS)) {
    // Avoid double-counting nested markup, e.g. a blockquote containing p.
    if (el.querySelector(BLOCKS)) continue
    const text = norm(el.textContent)
    if (text.length < 3 || NOISE.test(text) || seen.has(text)) continue
    seen.add(text); paragraphs.push(text)
  }
  const captured = []
  let length = 0
  for (const paragraph of paragraphs) {
    const extra = paragraph.length + (captured.length ? 2 : 0)
    if (length + extra > limit) break
    captured.push(paragraph); length += extra
  }
  const cleaned = captured.join('\n\n')
  return {cleaned,words:words(cleaned),paragraph_count:paragraphs.length,captured_paragraphs:captured.length,truncated:captured.length<paragraphs.length}
}

export function selectArticleBody(document, sciDev = false, limit = ARTICLE_BODY_LIMIT, publisherHost = "") {
  // Explicit ordered selectors. A comma-list querySelector may return an
  // enclosing <article> before a specific body, including unrelated content.
  const selectors = sciDev ? ['.fl-module-fl-post-content .fl-module-content'] : publisherHost === 'news.mongabay.com' ? ['article.post.type-post.status-publish'] : publisherHost === '360info.org' ? ['article .copy.main-copy'] : [
    // Verified Global Voices single-article template (not the site-wide main).
    ...(publisherHost === 'globalvoices.org' ? ['.full-article .entry','.entry-container .entry'] : []),
    '[itemprop="articleBody"]','.article-body','.article__body','.story-body','.post-content',
    '.entry-content','.article-content','.post-body','article'
  ]
  for (const selector of selectors) {
    let best = null
    for (const root of document.querySelectorAll(selector)) {
      const result = collectArticleBody(root,limit)
      if (result.words < 95 || result.cleaned.length < 500) continue
      if (!best || result.words > best.words) best = {...result,root,selector}
    }
    if (best) {
      const pagination = Boolean(best.root.querySelector('a[rel="next"], .page-links, .post-pagination, .article-pagination'))
      const {root,...body} = best
      return {...body,pagination_detected:pagination,capture_status:body.truncated?'character_limit':pagination?'pagination_detected':'visible_body_captured'}
    }
  }
  throw new Error('Substantive visible article body was not identified')
}

function urlIdentity(raw,base) {
  try {
    const u = new URL(raw,base)
    if(u.protocol!=='https:' || u.username || u.password || u.port)return ''
    return u.hostname.toLowerCase().replace(/^www\./,'')+u.pathname.replace(/\/$/,'')
  } catch { return '' }
}
export function sameArticlePage(a,b) {
  const x=urlIdentity(a,b),y=urlIdentity(b,b)
  return Boolean(x&&x===y)
}
export function accessRestricted(document, pageUrl) {
  // Structured access metadata may signal a paywall, but structured body
  // text is deliberately never extracted. Only check the current page.
  if (document.querySelector('meta[property="article:content_tier"][content="locked"], meta[name="robots"][content*="noarchive"], meta[name="robots"][content*="noai"], article .paywall, article .subscription-wall, article [data-paywall="true"]')) return true
  for (const script of Array.from(document.querySelectorAll('script[type="application/ld+json"]')).slice(0,12)) {
    const raw=String(script.textContent||'')
    if(raw.length>300000)continue
    let data;try{data=JSON.parse(raw)}catch{continue}
    const stack=[data];let checked=0
    while(stack.length&&checked++<300){
      const node=stack.pop()
      if(Array.isArray(node)){stack.push(...node.slice(0,100));continue}
      if(!node||typeof node!=='object')continue
      if(Array.isArray(node['@graph']))stack.push(...node['@graph'].slice(0,100))
      const entity=node.mainEntityOfPage
      const urls=[node.url,node['@id'],typeof entity==='string'?entity:entity?.['@id']||entity?.url]
      if(urls.some(u=>typeof u==='string'&&sameArticlePage(u,pageUrl)) && (node.isAccessibleForFree===false || node.isAccessibleForFree==='false'))return true
    }
  }
  return false
}
export function approvedRedirect(current,location) {
  try {
    const a=new URL(current),b=new URL(location,a)
    if(b.protocol!=='https:'||b.username||b.password||b.port||a.hostname.toLowerCase().replace(/^www\./,'')!==b.hostname.toLowerCase().replace(/^www\./,''))return null
    b.hash='';return b
  }catch{return null}
}



// Carry provenance already established by the extractor. Missing bylines/dates
// remain missing rather than substituting RSS metadata for page metadata.
export function primaryArticleReference(primary, {sourceId,publisher,originalUrl,domain,retrievedAt,imageCandidate}) {
  if(!primary)return null
  const author=norm(primary.author)
  return {source_id:sourceId,publisher,url:originalUrl,evidence_type:'authorized_primary_article_text',
    text:primary.cleaned,title:primary.title,author:author||null,author_status:author?'captured':'unrecorded',
    published_at:norm(primary.published_at)||null,domain,image_candidate:imageCandidate||null,
    capture_status:primary.capture_status,paragraph_count:primary.paragraph_count,
    captured_paragraphs:primary.captured_paragraphs,retrieved_at:retrievedAt,metadata_version:1}
}
