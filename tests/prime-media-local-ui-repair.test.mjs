import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
test('light newsroom header gives wordmark, website link and user details readable dark text', () => {
  const css = read('../src/admin/PrimeAdminDesign.css')
  assert.match(css, /\.admin-shell \.admin-topbar \{\s*background: #fff;\s*color: #12243a;/)
  assert.match(css, /\.admin-shell \.admin-topbar-brand-name \{ color: #12243a; \}/)
  assert.match(css, /\.admin-shell \.admin-website-link \{ color: #334155; \}/)
  assert.match(css, /\.admin-shell \.admin-user-details small \{ color: #475569; \}/)
})
test('monitor distinguishes recorded jobs and stored queue status; refresh is visible-only and route buttons use permissions', () => {
  const overview = read('../src/admin/PrimeStageOverview.jsx')
  const dashboard = read('../src/admin/AdminDashboard.jsx')
  assert.match(overview, /Awaiting evidence/)
  assert.match(overview, /Eligible for preparation/)
  assert.match(overview, /Older than 72 hours/)
  assert.match(overview, /Recorded failures/)
  assert.match(overview, /document.visibilityState === 'visible'/)
  assert.match(overview, /inFlight.current/)
  assert.match(overview, /window.clearInterval/)
  assert.match(overview, /onInspect.canOpen/)
  assert.match(dashboard, /canOpen: \(destination\) => navGroups\.some/)
})
