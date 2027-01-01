// Public-facing quick links for the primary section menus.
// All destinations use the existing public search route; the primary "All" link
// continues to use the canonical category route from publicDiscovery.
const CATEGORY_MENU_ITEMS = Object.freeze({
  Sports: Object.freeze(['Football', 'Athletics', 'Rugby', 'Cricket', 'Basketball', 'Motorsport']),
  Technology: Object.freeze(['Artificial Intelligence', 'Innovation', 'Gadgets', 'Cybersecurity', 'Digital Policy']),
  Health: Object.freeze(['Public Health', 'Healthcare', 'Wellness', 'Medical Research', 'Mental Health']),
  Politics: Object.freeze(['National Politics', 'County Politics', 'Elections', 'Parliament', 'Governance']),
  Business: Object.freeze(['Economy', 'Markets', 'Banking', 'Agriculture', 'Entrepreneurship']),
  News: Object.freeze(['Kenya', 'Africa', 'World', 'Investigations', 'Education', 'Environment']),
  Entertainment: Object.freeze(['Music', 'Film and Television', 'Culture', 'Lifestyle', 'Celebrity'])
})

export function getPublicCategoryMenuItems(category) {
  const key = String(category || '').trim()
  return [...(CATEGORY_MENU_ITEMS[key] || [])]
}

export function getPublicCategoryMenuDefinitions() {
  return Object.fromEntries(Object.entries(CATEGORY_MENU_ITEMS).map(([category, items]) => [category, [...items]]))
}
