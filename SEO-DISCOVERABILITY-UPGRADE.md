# Prime Media — SEO, Google News & Discoverability Upgrade

## Homepage search presentation
- The production prerender now writes a canonical homepage URL based on the HTTPS public site origin.
- Homepage title and description are explicit and stable.
- Open Graph website metadata and X/Twitter summary metadata are emitted for homepage previews.
- Crawler directives allow indexing and request large image previews, subject to each crawler's own policies.
- `NewsMediaOrganization` and `WebSite` structured data are emitted as JSON-LD.
- The WebSite schema advertises the existing `/?q={search_term_string}` public search route using `SearchAction`.

## Feed and installability discovery
- The root HTML advertises `/feed.xml` through an RSS alternate link.
- The root HTML advertises `/site.webmanifest`.
- The web manifest declares `/` as both the application start URL and scope.
- The existing production catalogue continues generating the XML sitemap, Google News sitemap, RSS feed and robots.txt from published, public article records only.

## Article SEO retained
- Article-specific title and description.
- Canonical article URL.
- Open Graph and X/Twitter social preview tags.
- Published and modified timestamps when present.
- NewsArticle JSON-LD with headline, publisher, author, section, keywords and available hero image.
- No-JavaScript headline and summary fallback.

## Security and publication filtering
- Homepage SEO requires an HTTPS origin.
- JSON-LD continues to be serialized with script-breaking characters escaped.
- The catalogue generator continues excluding drafts, private and future-dated stories.
- The article build still reads only the public published article projection.
- No Supabase schema, RLS policy, credential or production record was changed.

## Validation
- Full Node test suite: **423 passed, 0 failed**.
- `node --check scripts/prerender-articles.mjs`: passed.
- `node --check src/lib/publicSeo.mjs`: passed.
- `public/site.webmanifest` JSON parse: passed.
- Vite audit and production build were not run because project dependencies are not installed in this packaging environment. Run `npm ci` and `npm run check` on the Windows development machine before deploying.
- No production deployment was made.

## Production domain reminder
The production build must have a valid HTTPS public origin through `VITE_PUBLIC_SITE_URL`, or a valid Netlify `URL` / `DEPLOY_PRIME_URL`. Set `VITE_PUBLIC_SITE_URL` to the canonical public domain when the production domain is confirmed so canonical URLs and generated sitemap links use the permanent domain rather than a deploy-preview hostname.
