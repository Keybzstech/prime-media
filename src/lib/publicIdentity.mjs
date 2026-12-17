export const DEFAULT_PUBLIC_BYLINE = 'Prime Media Editorial Desk'

export function resolvePublicByline(value) {
  const candidate = String(value ?? '').replace(/\s+/g, ' ').trim()
  return candidate ? candidate.slice(0, 120) : DEFAULT_PUBLIC_BYLINE
}
