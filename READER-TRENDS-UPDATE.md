# Prime Media — Reader Trends & Most-Discussed Stories

## What changed

### Trending with readers
- The homepage now shows a compact reader-activity section.
- Stories are ranked using recorded article likes plus newsroom-approved comments.
- Cards display the actual like and approved-comment totals used for ranking.
- Ties are resolved by approved-comment count, then publication date.
- Stories with no recorded engagement are not labelled trending.

### Most discussed
- A separate list ranks published stories by approved comments.
- Pending, rejected, or otherwise unapproved comments are excluded.
- The list shows the actual approved-comment count for each story.

### Data and privacy
- The public page requests only `article_id` from the existing engagement tables.
- Comment queries explicitly filter to `status = 'approved'`.
- Results are limited to the currently published article IDs and paginated in batches.
- No names, comment text, visitor IDs, or other reader details are fetched for ranking.
- No database schema, RLS policy, or Supabase migration was changed.
- If Supabase is not configured or the engagement queries fail, the ranking panel stays hidden rather than displaying invented numbers.

### Existing features retained
- Followed newsroom sections and local recently-read list.
- Saved stories, article likes and comment moderation.
- Compact homepage, hover navigation, social sharing, article reading and in-page video experience.
- Existing Supabase configuration and public article loading.

## Validation
- Full Node test suite: **399 passed, 0 failed**.
- Reader trend ranking tests cover verified count aggregation, approved comments, ordering, empty engagement and display limits.
- The audit and production build could not run in this packaging environment because `node_modules` (including Vite) is not installed. Run `npm ci` and `npm run check` on Windows before deployment.
- No production deployment or database changes were made.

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

5. Open the homepage. The "Trending with readers" and "Most discussed" sections appear only when Supabase returns actual likes or approved comments for published stories.
