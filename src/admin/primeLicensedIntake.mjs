// Private editor eligibility only. Adding a site or permitting research is not a reuse grant.
import { researchHost } from '../../supabase/functions/_shared/researchEligibility.mjs'
const active = (item, source, now=Date.now()) => {
  if (!item || !source || item.source_id!==source.id || item.review_status!=='pending' ||
      item.published_article_id || source.enabled!==true || source.usage_permission!=='approved' ||
      !['approved','partial'].includes(source.rights_status) || !String(source.rights_reference||'').trim() ||
      !researchHost(item.original_url) || researchHost(item.original_url)!==researchHost(source.source_homepage)) return false
  return source.rights_expires_at==null || (Number.isFinite(Date.parse(source.rights_expires_at)) && Date.parse(source.rights_expires_at)>now)
}
export function licensedTextReference(item, source, capture, now=Date.now()) {
  if(!active(item,source,now) || item.full_text_permission!=='approved' ||
     source.full_text_research_allowed!==true || source.commercial_republication_allowed!==true ||
     source.content_reuse_allowed!==true || !capture || capture.url!==item.original_url ||
     capture.captureStatus!=='visible_body_captured' || String(capture.text||'').trim().length<600) return ''
  return String(capture.text).trim()
}
export function registeredImageReuse(item, source, now=Date.now()) {
  return active(item,source,now) && item.image_permission==='approved' && source.image_reuse_allowed===true
}
