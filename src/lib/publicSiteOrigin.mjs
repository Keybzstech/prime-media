/**
 * Resolve the public origin used by canonical URLs, SEO and prerendering.
 * Cloudflare Pages is the production host; non-main preview builds use their
 * unique CF_PAGES_URL while the main branch keeps the canonical pages.dev URL.
 */
const DEFAULT_CANONICAL_SITE_URL = 'https://the-prime-media.pages.dev'

export function resolvePublicSiteOrigin(env = {}) {
  const explicit = String(env.VITE_PUBLIC_SITE_URL || '').trim()
  if (explicit) return explicit

  const branch = String(env.CF_PAGES_BRANCH || '').trim()
  const pagesUrl = String(env.CF_PAGES_URL || '').trim()
  if (branch && branch !== 'main' && pagesUrl) return pagesUrl

  return String(env.URL || env.DEPLOY_PRIME_URL || DEFAULT_CANONICAL_SITE_URL).trim()
}
