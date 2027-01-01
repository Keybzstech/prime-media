export const GALLERY_FIELDS = ['id','object_path','alt_text','caption','credit','licence','licence_url','source_page']
export function gallerySnapshot(row) {
  return Object.fromEntries(GALLERY_FIELDS.map(key => [key,row[key] ?? null]))
}
export function galleryValidation(gallery,heroId) {
  if (!Array.isArray(gallery) || gallery.length > 3) return 'Select at most three additional photographs.'
  if (gallery.length && !heroId) return 'Select a verified featured photograph first.'
  const seen=new Set([String(heroId||'').toLowerCase()])
  for (const item of gallery) {
    const id=String(item?.id||'').toLowerCase()
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id) || seen.has(id)) return 'Fill every selected image slot with a different verified photograph.'
    seen.add(id)
  }
  return ''
}
