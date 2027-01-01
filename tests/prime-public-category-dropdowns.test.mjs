import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { getPublicCategoryMenuItems, getPublicCategoryMenuDefinitions } from '../src/lib/publicCategoryNavigation.mjs'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

const expectedCategories = ['Sports', 'Technology', 'Health', 'Politics', 'Business', 'News', 'Entertainment']

test('every primary public category has a useful submenu', () => {
  const definitions = getPublicCategoryMenuDefinitions()
  assert.deepEqual(Object.keys(definitions), expectedCategories)
  for (const category of expectedCategories) {
    assert.ok(getPublicCategoryMenuItems(category).length >= 4, `${category} should have at least four submenu links`)
  }
})

test('category submenu arrays are copied so callers cannot mutate defaults', () => {
  const first = getPublicCategoryMenuItems('Sports')
  first.push('Injected item')
  assert.equal(getPublicCategoryMenuItems('Sports').includes('Injected item'), false)
})

test('main category headings are rendered as hover-enabled details menus', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /const categoryMenus = \(mobile = false\)/)
  assert.match(app, /className=\{mobile \? 'nav-topic-menu nav-category-menu is-mobile' : 'nav-topic-menu nav-category-menu'\}/)
  assert.match(app, /onPointerEnter=\{event => handleCategoryPointerEnter\(event, menuId, mobile\)\}/)
  assert.match(app, /onPointerLeave=\{event => handleCategoryPointerLeave\(event, menuId, mobile\)\}/)
  assert.match(app, /Explore \{category\}/)
  assert.match(app, /All \{category\}/)
})

test('desktop and mobile navigation both include category dropdowns and retain Home', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /\{homeLink\(\)\}[\s\S]*?\{categoryMenus\(\)\}[\s\S]*?\{topicMenus\(\)\}/)
  assert.match(app, /\{homeLink\(true\)\}[\s\S]*?\{categoryMenus\(true\)\}[\s\S]*?\{topicMenus\(true\)\}/)
})

test('dropdown keyboard navigation supports Escape, arrows, Home and End', async () => {
  const app = await read('../src/App.jsx')
  const handler = app.slice(app.indexOf('function handleTopicMenuKeyDown'), app.indexOf('const topicMenus'))
  for (const key of ['Escape', 'ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End']) assert.ok(handler.includes(`'${key}'`))
  assert.match(handler, /summary\?\.focus\(\)/)
  assert.match(handler, /links\[0\]\?\.focus\(\)/)
})

test('category labels have no arrow and reveal menus directly on hover', async () => {
  const app = await read('../src/App.jsx')
  const css = await read('../src/styles/primeMediaHeaderBehavior.css')
  assert.doesNotMatch(app, /nav-menu-caret/)
  assert.match(app, /handleCategoryPointerEnter/)
  assert.match(app, /handleCategoryPointerLeave/)
  assert.match(css, /nav-category-menu\[data-hover-open=\"true\"\] > \.nav-topic-panel/)
  assert.doesNotMatch(css, /nav-category-menu > summary \.nav-menu-caret/)
  assert.match(css, /\.nav-topic-panel-heading/)
})


test('desktop category menus reopen on every hover and never retain click-open state', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /if \(event\.currentTarget\?\.open\) event\.currentTarget\.open = false/)
  assert.match(app, /event\.preventDefault\(\)[\s\S]*?menu\.open = false/)
  assert.match(app, /setHoveredTopicId\(menuId\)/)
  assert.match(app, /setHoveredTopicId\(current => current === menuId \? null : current\)/)
})

test('desktop category dropdown stays under the pointer and has a polished hover panel', async () => {
  const css = await read('../src/styles/primeMediaHeaderBehavior.css')
  assert.match(css, /\.nav-category-menu:hover > \.nav-topic-panel/)
  assert.match(css, /\.nav-category-menu:focus-within > \.nav-topic-panel/)
  assert.match(css, /top: calc\(100% - 1px\)/)
  assert.match(css, /pointer-events: auto/)
  assert.match(css, /border-top: 3px solid #c91c2c/)
  assert.match(css, /box-shadow: 0 16px 34px/)
})
