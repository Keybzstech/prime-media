/**
 * Return unique, published articles not already allocated to the homepage lead,
 * latest feed, sidebar, or category desks. This powers the progressive "Load more"
 * section without repeating a story in another homepage slot.
 */
export function selectHomepageOverflowStories(articles, allocatedIds = []) {
  const allocated = new Set(
    (Array.isArray(allocatedIds) ? allocatedIds : [])
      .filter(id => id !== null && id !== undefined && String(id).trim() !== '')
      .map(id => String(id).trim())
  )
  const seen = new Set()

  return (Array.isArray(articles) ? articles : []).filter(article => {
    const id = article?.id
    if (id === null || id === undefined || String(id).trim() === '') return false
    const key = String(id).trim()
    if (allocated.has(key) || seen.has(key)) return false
    seen.add(key)
    return true
  })
}
