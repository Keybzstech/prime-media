import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  DEFAULT_PUBLIC_SITE_NAVIGATION,
  normalizePublicSiteNavigation
} from '../src/lib/publicSiteNavigation.mjs'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('header behaviour defaults to sticky positioning and hover activation', () => {
  const config = normalizePublicSiteNavigation({})
  assert.deepEqual(config.headerBehavior, {
    position: 'sticky',
    desktopMenuTrigger: 'hover'
  })
})

test('header behaviour accepts all supported positioning and activation options', () => {
  for (const position of ['static', 'sticky', 'fixed']) {
    for (const desktopMenuTrigger of ['hover', 'click', 'both']) {
      const config = normalizePublicSiteNavigation({
        headerBehavior: { position, desktopMenuTrigger }
      })
      assert.deepEqual(config.headerBehavior, { position, desktopMenuTrigger })
    }
  }
})

test('invalid header behaviour values safely fall back to public defaults', () => {
  const config = normalizePublicSiteNavigation({
    headerBehavior: {
      position: 'floating',
      desktopMenuTrigger: 'automatic'
    }
  })
  assert.deepEqual(config.headerBehavior, DEFAULT_PUBLIC_SITE_NAVIGATION.headerBehavior)
})

test('public navigation normalization exposes only the two safe header behaviour fields', () => {
  const config = normalizePublicSiteNavigation({
    headerBehavior: {
      position: 'fixed',
      desktopMenuTrigger: 'both',
      adminOnly: true,
      serviceRoleKey: 'must-not-leak'
    },
    administratorEmail: 'private@example.test'
  })
  assert.deepEqual(config.headerBehavior, { position: 'fixed', desktopMenuTrigger: 'both' })
  assert.equal('administratorEmail' in config, false)
  assert.equal('serviceRoleKey' in config.headerBehavior, false)
  assert.deepEqual(Object.keys(config.headerBehavior).sort(), ['desktopMenuTrigger', 'position'])
})

test('administrator settings expose header positioning and desktop activation choices', async () => {
  const settings = await read('../src/admin/PublicSiteNavigationSettings.jsx')
  assert.match(settings, /Header behaviour/)
  assert.match(settings, /value="static"/)
  assert.match(settings, /value="sticky"/)
  assert.match(settings, /value="fixed"/)
  assert.match(settings, /value="hover"/)
  assert.match(settings, /value="click"/)
  assert.match(settings, /value="both"/)
  assert.match(settings, /headerBehavior/)
})

test('public header applies saved positioning and passes trigger mode to navigation', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /data-header-position=\{headerBehavior\.position\}/)
  assert.match(app, /headerBehavior=\{headerBehavior\}/)
  assert.match(app, /onHeaderBehaviorChange=\{setHeaderBehavior\}/)
  assert.match(app, /data-desktop-trigger=\{desktopMenuTrigger\}/)
  assert.match(app, /site-header-spacer/)
})

test('header dropdown panels overlay the page and do not affect header flow', async () => {
  const css = await read('../src/styles/primeMediaHeaderBehavior.css')
  assert.match(css, /position:\s*absolute/)
  assert.match(css, /data-desktop-trigger="hover"/)
  assert.match(css, /data-desktop-trigger="click"/)
  assert.match(css, /data-desktop-trigger="both"/)
  assert.match(css, /data-header-position="sticky"/)
  assert.match(css, /data-header-position="fixed"/)
  assert.match(css, /prefers-reduced-motion/)
})

test('desktop hover mode opens from real mouse and pen pointer entry without requiring a click', async () => {
  const app = await read('../src/App.jsx')
  const css = await read('../src/styles/primeMediaHeaderBehavior.css')
  assert.match(app, /desktopMenuTrigger !== 'hover'/)
  assert.match(app, /onPointerEnter=\{event => handleTopicPointerEnter\(event, topic\.id, mobile\)\}/)
  assert.match(app, /onPointerLeave=\{event => handleTopicPointerLeave\(event, topic\.id, mobile\)\}/)
  assert.match(app, /data-hover-open=\{!mobile && hoveredTopicId === topic\.id \? 'true' : undefined\}/)
  assert.match(app, /event\.preventDefault\(\)/)
  assert.match(app, /event\.key === 'Escape'/)
  assert.match(css, /data-hover-open="true"/)
  assert.match(css, /any-hover:\s*hover/)
})

test('hover state is limited to mouse and pen pointers and is cleared when pointer leaves', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /event\.pointerType === 'mouse' \|\| event\.pointerType === 'pen'/)
  assert.match(app, /setHoveredTopicId\(current => current === topicId \? null : current\)/)
  assert.match(app, /onPointerLeave=/)
})



test('click activation remains click-only while keyboard focus can still reveal the submenu', async () => {
  const css = await read('../src/styles/primeMediaHeaderBehavior.css')
  assert.match(css, /data-desktop-trigger="click".*?:not\(\[open\]\)/s)
  assert.match(css, /:has\(:focus-visible\)/)
  assert.match(css, /pointer-events:\s*none/)
})

test('desktop dropdowns are not clipped by the legacy responsive horizontal nav scroller', async () => {
  const css = await read('../src/styles/primeMediaHeaderBehavior.css')
  assert.match(css, /@media \(min-width: 761px\) and \(max-width: 1200px\)/)
  assert.match(css, /\.site \.nav-items\[data-desktop-trigger\][\s\S]*?overflow:\s*visible/)
  assert.match(css, /flex-wrap:\s*wrap/)
})

test('mobile topic menus retain native tap-to-open behaviour', async () => {
  const app = await read('../src/App.jsx')
  const css = await read('../src/styles/primeMediaHeaderBehavior.css')
  assert.match(app, /mobile-sections-menu/)
  assert.match(app, /mobile \|\| desktopMenuTrigger !== 'hover'/)
  assert.match(css, /@media \(max-width: 760px\)/)
  assert.match(css, /nav-topic-menu\[open\] > \.nav-topic-panel/)
})
