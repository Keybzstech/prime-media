# Prime Media — social-first sharing and reading update

## Reader and sharing improvements

### Share-ready story text
Every article now has a **Copy story + link** action. It copies:
- The published headline
- A clean, short summary (up to 180 characters)
- The canonical full-article URL
- THE PRIME MEDIA attribution

The native share sheet includes the headline, summary and article URL. WhatsApp and Telegram share the headline, summary and link. X receives a compact headline/summary plus the URL. Facebook and LinkedIn receive the canonical article URL and use the page's crawler-readable preview metadata.

### Social preview cards
Article pages now publish Open Graph and X/Twitter card metadata during the production prerender:
- Article title and summary
- Canonical article URL
- Public HTTPS lead image and accessible image alt text
- Article type, publication locale, author, category and publication date where available

This is important because Facebook and X crawlers generally read the initial HTML; they cannot be relied on to execute the React page and discover metadata later. `npm run build` runs `scripts/prerender-articles.mjs` to generate static article HTML from publicly published records.

### In-page video
When a published article has a verified supported video URL, it is presented in a labelled, responsive watch section above the article text. Readers can watch and then continue reading the same story page.

### Mobile presentation
Sharing controls and video blocks have larger touch targets and responsive spacing.

## Platform limitation
Facebook and X control their own feed previews and link-opening behaviour. Prime Media can provide rich share cards and compact preview text, but cannot force a social platform to display the entire external article inside its feed. When a reader opens the link, the platform may use its own in-app browser or the device's configured browser. The full article remains on Prime Media.

## Validation
- Node automated tests: **369 passed, 0 failed**.
- `node --check` passed for `src/lib/publicSocialSharing.mjs`, `src/lib/publicSeo.mjs` and `scripts/prerender-articles.mjs`.
- Full audit/build was not run in this packaging environment because project dependencies (including Vite) are not installed. Run `npm ci` then `npm run check` in the Windows project folder before deployment.
- No production deployment or Supabase database change was made.

## Deployment reminder
Set `VITE_PUBLIC_SITE_URL=https://the-prime-media.pages.dev`, `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in the build environment. Do not expose service-role keys in Vite/browser variables. Rebuild and deploy the site before expecting updated Facebook/X share cards. Social networks may cache old previews; use their official link-preview debugging tools to refresh a URL after deployment.
