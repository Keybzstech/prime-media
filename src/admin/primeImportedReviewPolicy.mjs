const trim = v => String(v ?? '').trim()
export const REVIEW_FIELDS = [
  'facts_checked', 'rights_checked', 'attribution_checked', 'image_checked'
]
export const ARTICLE_FIELDS = 'id,title,slug,summary,excerpt,body,category,seo_title,seo_description,hero_image,hero_image_alt,hero_image_credit,hero_image_license,hero_image_media_id,status,is_public,updated_at'

export function buildEditorialReview(article, queue, work, values) {
  if (!article?.id || article.status !== 'draft' || !queue?.id || !trim(queue.original_url)) throw new Error('Open an imported, unpublished draft with its original source.')
  if (!/^https:\/\//i.test(trim(article.hero_image))) throw new Error('Choose and save the featured photograph in Articles first.')
  if (REVIEW_FIELDS.some(key => values[key] !== true)) throw new Error('Complete all four human verification checks.')
  const credit = trim(values.credit)
  const alt = trim(values.alt)
  const permission = trim(values.permission)
  const notes = trim(values.notes)
  const required = values.noCredit !== true
  if (!alt) throw new Error('Add descriptive alternative text for the selected image.')
  if (required && !credit) throw new Error('Provide a credit, or explicitly confirm that the permission or licence does not require a separate credit.')
  if (permission.length < 15) throw new Error('Document ownership, licence or written permission in at least 15 characters.')
  if (notes.length < 20) throw new Error('Record factual and attribution verification in at least 20 characters.')
  return {
    queue_id: queue.id,
    headline: trim(article.title),
    body: String(article.body ?? ''),
    summary: trim(article.summary || article.excerpt),
    category: trim(article.category),
    seo_title: trim(article.seo_title || article.title).slice(0, 100),
    seo_description: trim(article.seo_description).slice(0, 200),
    slug: trim(article.slug),
    featured_image_url: trim(article.hero_image),
    featured_image_alt: alt,
    featured_image_credit: credit || null,
    featured_image_credit_required: required,
    featured_image_license: permission,
    verification_notes: [
      notes,
      required ? 'Editor confirmed any required photographer attribution.' : 'Editor confirmed ownership or permission allows publication without a separate photographer credit.',
    ].join('\n'),
    source_citations: Array.isArray(work?.source_citations) && work.source_citations.length
      ? work.source_citations
      : [{ url: queue.original_url, publisher: queue.source_name || 'Original source', role: 'Private source reference; editor reviewed.' }],
    editorial_status: 'editing',
    facts_checked: true, rights_checked: true, attribution_checked: true, image_checked: true
  }
}
export function articlePhotoPatch(article, values) {
  // Do not alter the selected photo, body, author, status or approval.
  return {
    hero_image_alt: trim(values.alt),
    hero_image_credit: trim(values.credit) || null,
    is_public: values.showOnPublication === true
  }
}
export function blankReview(article, work) {
  const samePhoto = Boolean(article?.hero_image) && article.hero_image === work?.featured_image_url
  return {
    facts_checked: false, rights_checked: false, attribution_checked: false, image_checked: false,
    noCredit: samePhoto && work?.featured_image_credit_required === false,
    credit: article?.hero_image_credit || '',
    alt: article?.hero_image_alt || '',
    permission: (samePhoto ? work?.featured_image_license : '') || article?.hero_image_license || '',
    notes: work?.verification_notes || '',
    showOnPublication: article?.is_public !== false
  }
}
