# Prime Media — Live Newsroom & Watch-and-Read Upgrade

## What changed

### Live Now homepage experience
- The homepage now surfaces articles that the newsroom has explicitly marked `is_live`.
- The lead live story uses its validated article video URL when one is available; otherwise it shows the story image.
- Additional active live stories appear in a compact list.
- Readers can open a live story to watch its video, read the full report and join the existing moderated discussion.
- No video is autoplayed.

### Live coverage following
- Readers can follow or unfollow a live story.
- Followed live article IDs are stored locally on the current device.
- No reader profile, email address or personal identity is collected for this feature.
- Follow state is not a push-notification subscription; it simply remembers the reader's chosen coverage.

### Breaking-news integration
- The breaking-news strip now prioritises a story that is actively marked LIVE.
- The selected article page displays a LIVE COVERAGE indicator when the newsroom has marked it live.
- The homepage shows the most recently updated active coverage first.

### Refresh behaviour
- Live state uses the existing public articles feed.
- The existing Supabase Realtime article subscription refreshes article state when article changes are delivered.
- The existing polling/focus fallback remains in place.
- The existing validated video URL handling is reused.

## Data and security
- The public article query now includes the existing `is_live` flag used by the newsroom's live-breaking control.
- The public interface only shows articles already returned by the published/public article query and explicitly marked live.
- No new database table, schema migration, RLS policy or RPC was introduced.
- Existing article comments and moderation remain unchanged.
- Video embeds continue to use the validated embed URL, a restrictive iframe sandbox and no autoplay.
- `.env.local`, service-role credentials and other private environment files are excluded.

## Validation
- Full Node test suite: **409 passed, 0 failed**.
- `node --check` passed for the live coverage helper, public article data module, reader trends module and prerender script.
- Vite audit/production build could not be run in this packaging environment because `node_modules` (including Vite) is not installed. Run `npm ci` and `npm run check` on Windows before deployment.
- No production deployment or database changes were made.

## Apply on Windows
1. Stop Vite with Ctrl+C.
2. Extract this ZIP over the existing Prime Media project folder.
3. Keep the existing `.env.local`; it is not included in this ZIP.
4. Run:

```powershell
npm ci
npm run check
npm run dev
```

5. In the newsroom, open a published breaking story and use the existing **Start LIVE coverage** action. Add a valid video URL to the story if a live player should appear. Return to the public homepage and confirm the Live Now panel appears. End LIVE coverage from the newsroom when the event is over.
