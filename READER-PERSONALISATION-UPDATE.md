# Prime Media — Reader Personalisation & Return Visits

## New reader-facing features

### Follow newsroom desks
- The homepage includes a compact "Make your news feed yours" section.
- Readers can follow or unfollow available editorial categories.
- Followed categories are saved in the browser's local storage on that device.
- The personalised story row surfaces published stories in followed categories.
- Category preferences are not sent to Supabase or any analytics service.

### Recently opened stories
- When a published article is opened, its ID is added to a local recently-read list.
- The list is capped at eight unique article IDs and ordered newest first.
- The homepage can show "Pick up where you left off" links for those stories.
- Readers can clear their local reading history at any time.
- Only article IDs are stored locally; no name, email, or reading profile is collected.

### Existing behaviour preserved
- Supabase public article loading remains unchanged.
- Existing saved-story and like storage remain separate.
- Comment moderation and newsroom approval remain unchanged.
- Hover navigation, compact homepage, article layout, social share metadata and video embeds are preserved.
- No database migrations or policy changes were made.

## Validation
- Full Node test suite: **390 passed, 0 failed**.
- `node --check` passed for the new reader personalisation module and the existing social metadata modules.
- A production Vite build was not run in this packaging environment because `node_modules` is not installed. Run `npm ci` and `npm run check` on Windows before deployment.
- No production deployment was made.

## Apply on Windows
1. Stop Vite with Ctrl+C.
2. Extract this ZIP over the current project directory.
3. Keep the existing `.env.local`; it is not included in this ZIP.
4. Run:

```powershell
npm ci
npm run check
npm run dev
```

5. Open the homepage, follow two or more sections, open a story, return home and confirm it appears under "Pick up where you left off". Use "Clear history" to remove the local recent list.
