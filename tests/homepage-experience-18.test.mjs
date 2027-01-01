import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  authorSlug, authorPath, readAuthorRoute, buildAuthorDirectory,
  findAuthorProfile, filterPublicStoriesWithAuthor
} from '../src/lib/publicAuthors.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const app = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8')
const css = fs.readFileSync(path.join(root, 'src/styles/primeMediaHomepage18.css'), 'utf8')
const stories = [
  { id: '1', slug: 'kenya-budget', title: 'Kenya budget update', category: 'Business', author: 'Jane Ochieng', summary: 'County finance and public spending', tags: ['Budget'], datePublished: '2026-12-22T10:00:00Z' },
  { id: '2', slug: 'schools-report', title: 'Schools expand access', category: 'News', author: 'Jane Ochieng', summary: 'Education access across counties', tags: ['Education'], datePublished: '2026-12-21T10:00:00Z' },
  { id: '3', slug: 'sports-report', title: 'Local sport development', category: 'Sports', author: 'Peter Mwangi', summary: 'Grassroots sport', tags: ['Sport'], datePublished: '2026-12-20T10:00:00Z' },
  { id: '4', slug: 'private-draft', title: 'Private draft', category: 'News', author: 'Jane Ochieng', status: 'draft' }
]

test('author slugs and canonical contributor paths are stable and URL-safe', () => {
  assert.equal(authorSlug('  Jane   Ochieng  '), 'jane-ochieng')
  assert.equal(authorSlug('A&B News'), 'a-and-b-news')
  assert.equal(authorPath('Jane Ochieng'), '/author/jane-ochieng/')
  assert.equal(readAuthorRoute({ pathname: '/author/jane-ochieng/' }).slug, 'jane-ochieng')
  assert.equal(readAuthorRoute({ pathname: '/news/kenya-budget' }).type, 'home')
})

test('author directory is derived only from supplied published article bylines', () => {
  const directory = buildAuthorDirectory(stories)
  assert.deepEqual(directory.map(item => [item.name, item.articleCount]), [['Jane Ochieng', 2], ['Peter Mwangi', 1]])
  assert.equal('bio' in directory[0], false)
  assert.equal('credentials' in directory[0], false)
})

test('author profile contains the matching byline and its article list, not an invented biography', () => {
  const profile = findAuthorProfile(stories, 'jane-ochieng')
  assert.equal(profile.name, 'Jane Ochieng')
  assert.equal(profile.articleCount, 2)
  assert.deepEqual(profile.stories.map(item => item.id), ['1', '2'])
  assert.equal(findAuthorProfile(stories, 'unknown-writer'), null)
})

test('search matches headline, topic, section and published byline with multiword queries', () => {
  assert.deepEqual(filterPublicStoriesWithAuthor(stories, { search: 'jane' }).map(item => item.id), ['1', '2'])
  assert.deepEqual(filterPublicStoriesWithAuthor(stories, { search: 'peter sport' }).map(item => item.id), ['3'])
})

test('author, category and saved-story filters compose without leaking unrelated articles', () => {
  assert.deepEqual(filterPublicStoriesWithAuthor(stories, { author: 'jane-ochieng', category: 'News' }).map(item => item.id), ['2'])
  assert.deepEqual(filterPublicStoriesWithAuthor(stories, { author: 'jane-ochieng', savedIds: ['1'] }).map(item => item.id), ['1'])
  assert.deepEqual(filterPublicStoriesWithAuthor(stories, { author: 'peter-mwangi', search: 'budget' }), [])
})

test('public app exposes shareable contributor routes and byline-aware search', () => {
  assert.match(app, /readAuthorRoute/)
  assert.match(app, /filterPublicStoriesWithAuthor/)
  assert.match(app, /href=\{authorPath\(selected\.author/)
  assert.match(app, /Search headlines, topics, sections or authors/)
  assert.match(app, /Stories by \$\{authorProfile/)
})

test('editor picks use the newsroom featured flag and exclude test content', () => {
  assert.match(app, /item\.featured === true && !isWebsiteTestArticle\(item\)/)
  assert.match(app, /EDITOR'S PICKS/)
  assert.doesNotMatch(app, /MOST READ|TRENDING BY VIEWS/i)
})

test('contributor directory is accessible and responsive without invented author biographies', () => {
  assert.match(app, /Our contributors/)
  assert.match(app, /Profile details are limited to verified byline information/)
  assert.match(css, /\.homepage-contributors-grid/)
  assert.match(css, /@media \(max-width: 760px\)/)
  assert.match(css, /:focus-visible/)
})

test('Experience 18 adds no Supabase writes, migrations, credential handling or schema assumptions', () => {
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'src/lib/publicAuthors.mjs'), 'utf8'), /supabase|service_role|createClient|\.from\(|\.rpc\(/i)
  assert.doesNotMatch(app, /newsletter_subscribers|SUPABASE_SERVICE_ROLE_KEY|service_role/i)
})
