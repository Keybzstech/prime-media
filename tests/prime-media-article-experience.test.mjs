import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('article page has a clear community discussion heading and moderation notice', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /Join the conversation/)
  assert.match(app, /Comments are reviewed before they appear publicly/)
  assert.match(app, /reader-engagement-title/)
})

test('reader comments use semantic author, timestamp and reply controls', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /reader-comment-avatar/)
  assert.match(app, /<time dateTime=\{item\.created_at\}>/)
  assert.match(app, /reader-reply-button/)
  assert.match(app, /reader-thread-toggle/)
})

test('comment form has accessible labels, helpful placeholders and moderation explanation', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /comment-name-\$\{articleId\}/)
  assert.match(app, /What do you think about this story\?/)
  assert.match(app, /Your comment will appear after newsroom moderation/)
  assert.match(app, /Post comment/)
})

test('reader discussion appears before the related story recommendations', async () => {
  const app = await read('../src/App.jsx')
  const engagement = app.indexOf('<ArticleEngagement key={selected.id}')
  const related = app.indexOf('<RelatedStories articles={articles}')
  assert.ok(engagement >= 0 && related > engagement)
})

test('article experience styles define responsive reading, engagement and recommendation layouts', async () => {
  const css = await read('../src/styles/primeMediaArticleExperience.css')
  assert.match(css, /\.article-heading-copy h1/)
  assert.match(css, /\.article-reader \.article-body/)
  assert.match(css, /\.reader-engagement/)
  assert.match(css, /\.engagement-comment-form/)
  assert.match(css, /\.related-stories-grid/)
  assert.match(css, /@media \(max-width: 620px\)/)
  assert.match(css, /prefers-reduced-motion/)
})

test('article experience stylesheet loads after prior layout and social styles', async () => {
  const app = await read('../src/App.jsx')
  assert.ok(app.indexOf("import './styles/primeMediaArticleExperience.css'") > app.indexOf("import './styles/primeMediaCompactLayout.css'"))
})


test('inline article links stay in the reader and use SPA navigation for known published stories', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /const handleArticleBodyClick = event =>/)
  assert.match(app, /event\.target\?\.closest\?\.\('\.article-rich-text a\[href\]'\)/)
  assert.match(app, /const route = readPublicRoute\(destination\)/)
  assert.match(app, /const linkedArticle = findArticleForRoute\(articles, route\)/)
  assert.match(app, /event\.preventDefault\(\)\s+open\(linkedArticle\)/)
  assert.match(app, /id="article-body-content" tabIndex=\{-1\} onClick=\{handleArticleBodyClick\}/)
})

test('related story cards use the same in-page article navigation instead of a full reload', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /function RelatedStories\(\{ articles = \[\], current, excludeIds = \[\], onOpen \}\)/)
  assert.match(app, /className="related-story-card"[\s\S]*?onClick=\{event => \{[\s\S]*?onOpen\?\.\(item\)/)
  assert.match(app, /<RelatedStories articles=\{articles\} current=\{selected\}[\s\S]*?onOpen=\{open\} \/>/)
})
