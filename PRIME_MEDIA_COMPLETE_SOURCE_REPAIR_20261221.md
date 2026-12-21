# Prime Media: complete source capture and private drafting recovery
21 December 2026 — apply this cumulative patch at the current repository root.

Live backend deployments, verified by retrieval and exact bundle comparison:
- news-article-research V87
- newsroom-automation-worker V143
- existing news-image-download V49 retained
- existing publishing mode and approval modes unchanged, automatic mode active

Root cause: original article research response dropped the extracted author and capture status fields from primary_source, even while original_source and research_summary preserved these facts. The private preview worker refused those records. The new primaryArticleReference helper preserves exact source details, dates, author if recorded, capture status and paragraph counts. Missing dates and bylines remain missing; the editor explicitly sees when a byline requires checking. A confirmed missing byline can be used for a private research draft but never as a made-up attribution or permission. The worker still allows one local preview job at a time and never bypasses automatic publishing requirements. Original prose prompt now favors independent factual structure and forbids reproducing source phrasing; unchanged cached legacy format rechecks still reuse their original request key.

Database repair: 37 exact matching existing capture packets archived and repaired using metadata already present in the same response. 49 visible-body captures now recorded; 30 of the recovered records contain at least 300 source words. 29 lack a recorded byline; this is explicitly marked. This is not a publication clearance or a claim that 37 articles were drafted. No content rights were changed for the existing publishers.

Source coverage: official GroundUp South Africa news RSS registered as research-only, with source policy and official feed documented. See https://groundup.org.za/feeds/ and https://groundup.org.za/publish/. No blanket text or photo reuse and no public wire. 17 approved active research sources; feed ingestion not yet verified. The database operation SQL is included for documentation/reproducibility; **already applied to live Supabase; do not manually run it again.**

Strict automated publication: two independent corroborating publishers excluding the originating source, 300 qualifying corroboration words, 300 original article words and rights-verified image remain required. Manual mode stops at editor review. Automatic mode processes only eligible stories; private previews do not change approval/readiness. The most recent previously held near-eligible stories had only 62 and 152 qualifying words. Public publication count remained two at last verified check; do not claim a new publication or recovered AI draft until a completed job is logged.

Verification: 200 tests passed, Vite build succeeded, both updated edge functions syntax-bundled and checked. No signed-in end-to-end frontend check or production prerender with environment credentials. No Netlify production deploy or credit use. No new dependencies or increased local AI concurrency.
