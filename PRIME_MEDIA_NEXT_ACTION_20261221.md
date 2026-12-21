# Prime Media — Draft recovery and next publishing action (21 December 2026)

This cumulative patch includes the Simple Editing release and the subsequent backend formatting recovery fix. Apply to the repository root after Public Launch; also safe to overlay the already installed Simple Editing release. Preserve local changes first.

Live Supabase: newsroom-automation-worker v142, exact deployed bundle verified. Existing image-download v49 remains active. No changes to schedules, modes, database grants, publishing rules, AI model or Netlify.

At the live check, the system had 619 pending queue records, 4 saved drafts, 1 existing private preview, 2 public articles. Latest completed publication was 07:39 EAT. Recent runs had no errors but no qualifying corroboration, with 2 private draft results rejected for paragraph/length formatting. Both new rejected outputs were a single paragraph, at 281 and 332 words. 1 local AI job was processing.

Fix: deterministic sentence-boundary formatting, same words preserved, and a one-time recheck of old formatting-only rejection using the same cached job request key. Private drafts of at least 240 words can be offered for editorial expansion, marked short when below the 300-word publication requirement. All existing source-similarity, unsupported-number, rights and human-review constraints continue to apply. No extra local concurrency or forced retries. The strict independent corroboration/publication gate remains unchanged, and automatic-mode private previews do not set rewritten_draft.

198 tests passed and Vite production build succeeded; esbuild and syntax checks passed for the worker. Signed-in browser and eventual scheduled generation/publication were not verified at the time of packaging. No new production frontend deployment was requested or performed.
