# Prime Media — Article Experience and Reader Engagement Upgrade

## What changed

### Article presentation
- Clearer editorial hierarchy for category, headline, byline and publication details.
- More balanced featured image sizing and caption styling.
- Better reading measure, heading rhythm, blockquotes, article images and link presentation.
- Refined breadcrumbs, reading controls and table of contents.
- Responsive desktop, tablet and mobile article layouts with reduced wasted space.

### Reader engagement
- Reframed the discussion area as "Join the conversation".
- Clear moderation notice explains that comments are reviewed before publication.
- More prominent story recommendation action and like count.
- Cleaner comment form with accessible labels, helpful placeholders and post guidance.
- Improved comment cards with reader initials, timestamps, reply controls and official newsroom replies.
- Existing Supabase moderation flow, comment threading, reply depth limits and approved-comment reads are preserved.

### Reading journey
- Reader discussion now appears before the related-story recommendations.
- Related story cards have more consistent image proportions, compact descriptions and clearer headlines.
- Previous/next story controls are easier to find and use.
- Existing article share, save, video, font-size, print, table-of-contents and reading-progress features are preserved.

## Important implementation notes
- No database schema or Supabase policies were changed.
- No new unmoderated public publishing path was introduced. Comments still submit with `status: 'pending'`.
- Existing approved comments and newsroom replies continue using the current Supabase queries/RPC.
- No production deployment was made.
- `.env.local`, service-role credentials, `node_modules` and build output are excluded.

## Validation
- Full Node test suite: **380 passed, 0 failed**.
- Production audit/build could not be rerun in this packaging environment because project dependencies are not installed. Run `npm ci` and `npm run check` on Windows before deployment.

## Apply on Windows
1. Stop Vite with Ctrl+C.
2. Extract this ZIP over the current development project folder.
3. Keep the existing `.env.local` file (it is not in this ZIP).
4. Run:

```powershell
npm ci
npm run check
npm run dev
```

5. Open the local Vite URL, normally `http://localhost:5173`, and open a published story to test the article layout, comment form, likes, replies and related stories.
