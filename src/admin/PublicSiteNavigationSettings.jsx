import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import {
  DEFAULT_PUBLIC_SITE_NAVIGATION,
  normalizePublicSiteNavigation,
  validatePublicSiteNavigation
} from '../lib/publicSiteNavigation.mjs'
import './PublicSiteNavigationSettings.css'

const cloneDefaults = () => JSON.parse(JSON.stringify(DEFAULT_PUBLIC_SITE_NAVIGATION))
const makeId = prefix => `${prefix}-${Date.now().toString(36)}`

function moveItem(items, index, direction) {
  const next = [...items]
  const target = index + direction
  if (target < 0 || target >= next.length) return next
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}

export default function PublicSiteNavigationSettings({ isAdmin }) {
  const [config, setConfig] = useState(cloneDefaults)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    if (!isAdmin || !supabase) {
      setLoading(false)
      if (!supabase) setLoadError('Supabase is not configured. Navigation changes cannot be saved.')
      return undefined
    }
    let active = true
    const load = async () => {
      setLoading(true)
      setLoadError('')
      try {
        const { data, error } = await supabase
          .from('prime_public_site_navigation')
          .select('config')
          .eq('id', 1)
          .maybeSingle()
        if (error) throw error
        if (!data?.config) throw new Error('Navigation settings row is missing. Apply the Prime Media public navigation migration first.')
        if (active) setConfig(normalizePublicSiteNavigation(data.config))
      } catch (error) {
        if (active) setLoadError(error?.message || 'Could not load public navigation settings.')
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => { active = false }
  }, [isAdmin])

  function updateConfig(patch) {
    setConfig(previous => ({ ...previous, ...patch }))
    setMessage('')
  }

  function updateHeaderBehavior(patch) {
    setConfig(previous => ({
      ...previous,
      headerBehavior: { ...previous.headerBehavior, ...patch }
    }))
    setMessage('')
  }

  function updateColumn(columnId, patch) {
    setConfig(previous => ({
      ...previous,
      footerColumns: previous.footerColumns.map(column => column.id === columnId ? { ...column, ...patch } : column)
    }))
    setMessage('')
  }

  function updateColumnItem(columnId, itemId, patch) {
    setConfig(previous => ({
      ...previous,
      footerColumns: previous.footerColumns.map(column => column.id !== columnId ? column : {
        ...column,
        items: column.items.map(item => item.id === itemId ? { ...item, ...patch } : item)
      })
    }))
    setMessage('')
  }

  function addColumnItem(columnId) {
    const column = config.footerColumns.find(item => item.id === columnId)
    if (!column || column.items.length >= 30) return
    const id = makeId(columnId)
    updateColumn(columnId, { items: [...column.items, { id, label: 'New link', url: column.kind === 'social' ? '' : '/contact/', enabled: column.kind !== 'social' }] })
  }

  function removeColumnItem(columnId, itemId) {
    const column = config.footerColumns.find(item => item.id === columnId)
    if (column) updateColumn(columnId, { items: column.items.filter(item => item.id !== itemId) })
  }

  function updateTopic(topicId, patch) {
    setConfig(previous => ({ ...previous, topics: previous.topics.map(topic => topic.id === topicId ? { ...topic, ...patch } : topic) }))
    setMessage('')
  }

  function updateChild(topicId, childId, patch) {
    setConfig(previous => ({
      ...previous,
      topics: previous.topics.map(topic => topic.id !== topicId ? topic : {
        ...topic,
        children: topic.children.map(child => child.id === childId ? { ...child, ...patch } : child)
      })
    }))
    setMessage('')
  }

  function addTopic() {
    if (config.topics.length >= 40) return
    setConfig(previous => ({
      ...previous,
      topics: [...previous.topics, { id: makeId('topic'), label: 'New topic', active: true, showInHeader: true, showInFooter: true, children: [] }]
    }))
    setMessage('')
  }

  function addChild(topicId) {
    const topic = config.topics.find(item => item.id === topicId)
    if (!topic || topic.children.length >= 40) return
    updateTopic(topicId, { children: [...topic.children, { id: makeId('subtopic'), label: 'New subtopic', active: true }] })
  }

  async function save(event) {
    event.preventDefault()
    if (!isAdmin || !supabase || saving) return
    const validationErrors = validatePublicSiteNavigation(config)
    if (validationErrors.length) {
      setMessage(validationErrors.join(' '))
      return
    }
    setSaving(true)
    setMessage('')
    try {
      const safeConfig = normalizePublicSiteNavigation(config)
      const { data, error } = await supabase
        .from('prime_public_site_navigation')
        .update({ config: safeConfig })
        .eq('id', 1)
        .select('id')
        .maybeSingle()
      if (error) throw error
      if (!data) throw new Error('No settings were saved. Confirm that your administrator account has permission and the migration has been applied.')
      setConfig(safeConfig)
      setMessage('Public header and footer settings saved. The public website will refresh the navigation automatically.')
    } catch (error) {
      setMessage(`Save failed: ${error?.message || 'Unknown error'}`)
    } finally {
      setSaving(false)
    }
  }

  if (!isAdmin) return null

  return (
    <div className="prime-nav-settings">
      <div className="prime-nav-settings-intro">
        <div>
          <span className="admin-eyebrow">PUBLIC PRESENTATION</span>
          <h3>Header &amp; Footer</h3>
          <p>Manage public navigation, footer columns, social destinations and topic visibility. Only public-facing labels and URLs are stored here.</p>
        </div>
        <span className="prime-nav-public-badge">Public content only</span>
      </div>

      {loadError && <div className="prime-nav-alert" role="alert"><strong>Navigation settings need setup.</strong><span>{loadError}</span><small>Migration: <code>supabase/migrations/20261224044545_prime_public_site_navigation.sql</code></small></div>}
      {message && <div className={`prime-nav-alert ${/failed|error|missing|add a safe/i.test(message) ? 'is-error' : 'is-success'}`} role="status">{message}</div>}

      <form onSubmit={save} className="prime-nav-settings-form">
        <section className="admin-panel prime-nav-panel">
          <div className="prime-nav-panel-heading">
            <div>
              <h4>Header behaviour</h4>
              <p>Choose how the public masthead and navigation behave while visitors browse. These controls affect only the public-facing header.</p>
            </div>
            <span className="prime-nav-public-badge">Public display settings</span>
          </div>
          <div className="prime-nav-header-controls">
            <label>
              Header positioning
              <select
                value={config.headerBehavior.position}
                onChange={event => updateHeaderBehavior({ position: event.target.value })}
              >
                <option value="static">Static — scrolls with the page</option>
                <option value="sticky">Sticky — stays at the top while scrolling</option>
                <option value="fixed">Fixed — stays attached to the screen</option>
              </select>
            </label>
            <label>
              Desktop navigation activation
              <select
                value={config.headerBehavior.desktopMenuTrigger}
                onChange={event => updateHeaderBehavior({ desktopMenuTrigger: event.target.value })}
              >
                <option value="hover">Hover — opens when the cursor enters</option>
                <option value="click">Click — opens when selected</option>
                <option value="both">Both — hover or click</option>
              </select>
            </label>
          </div>
          <div className="prime-nav-header-note" role="note">
            <strong>Stable navigation and mobile support</strong>
            <p>Desktop dropdowns open over the page without changing the header height. Mobile navigation always uses tap-to-open, regardless of the desktop setting. Fixed positioning reserves the header's measured space so page content does not jump.</p>
          </div>
        </section>

        <section className="admin-panel prime-nav-panel">
          <div className="prime-nav-panel-heading"><div><h4>Footer identity</h4><p>Brand name and supporting message displayed above the four footer columns.</p></div></div>
          <div className="prime-nav-form-grid">
            <label>Publication name<input value={config.brandName} maxLength={80} onChange={event => updateConfig({ brandName: event.target.value })} /></label>
            <label>Tagline<input value={config.tagline} maxLength={140} onChange={event => updateConfig({ tagline: event.target.value })} /></label>
            <label className="prime-nav-wide">Copyright line<input value={config.copyrightText} maxLength={160} onChange={event => updateConfig({ copyrightText: event.target.value })} /><small>Use {'{year}'} to insert the current year automatically.</small></label>
          </div>
        </section>

        {config.footerColumns.filter(column => column.kind !== 'topics').map(column => (
          <section className="admin-panel prime-nav-panel" key={column.id}>
            <div className="prime-nav-panel-heading"><div><h4>{column.id === 'social' ? 'Social media links' : column.id === 'about' ? 'About links' : 'Explore & Read links'}</h4><p>{column.id === 'social' ? 'Only enabled links with valid HTTPS destinations appear publicly.' : 'Edit the link label, destination and public visibility.'}</p></div></div>
            <label className="prime-nav-column-title">Column heading<input value={column.title} maxLength={60} onChange={event => updateColumn(column.id, { title: event.target.value })} /></label>
            <div className="prime-nav-link-editor">
              {column.items.map(item => (
                <div className="prime-nav-link-row" key={item.id}>
                  <label>Link label<input value={item.label} maxLength={80} onChange={event => updateColumnItem(column.id, item.id, { label: event.target.value })} /></label>
                  <label>Destination URL<input value={item.url} maxLength={500} placeholder={column.kind === 'social' ? 'https://…' : '/about/ or https://…'} onChange={event => updateColumnItem(column.id, item.id, { url: event.target.value, ...(column.kind === 'social' && event.target.value.trim() ? { enabled: true } : {}) })} /></label>
                  <label className="prime-nav-checkbox"><input type="checkbox" checked={Boolean(item.enabled)} onChange={event => updateColumnItem(column.id, item.id, { enabled: event.target.checked })} /> Show publicly</label>
                  <button type="button" className="admin-small-button" onClick={() => removeColumnItem(column.id, item.id)} aria-label={`Remove ${item.label}`}>Remove</button>
                </div>
              ))}
            </div>
            <button type="button" className="admin-button admin-light" onClick={() => addColumnItem(column.id)} disabled={column.items.length >= 30}>+ Add link</button>
          </section>
        ))}

        <section className="admin-panel prime-nav-panel">
          <div className="prime-nav-panel-heading"><div><h4>Main topics &amp; subtopics</h4><p>Choose which topics appear in the public header and footer. Subtopics open a public story search using their topic label.</p></div><button type="button" className="admin-button admin-light" onClick={addTopic} disabled={config.topics.length >= 40}>+ Add main topic</button></div>
          <div className="prime-nav-topics">
            {config.topics.map((topic, index) => (
              <article className="prime-nav-topic-card" key={topic.id}>
                <div className="prime-nav-topic-heading">
                  <label className="prime-nav-topic-name">Main topic<input value={topic.label} maxLength={60} onChange={event => updateTopic(topic.id, { label: event.target.value })} /></label>
                  <div className="prime-nav-topic-actions">
                    <button type="button"
                      className="admin-small-button" onClick={() => setConfig(previous => ({ ...previous, topics: moveItem(previous.topics, index, -1) }))} disabled={index === 0} aria-label={`Move ${topic.label} up`}>↑</button>
                    <button type="button" className="admin-small-button" onClick={() => setConfig(previous => ({ ...previous, topics: moveItem(previous.topics, index, 1) }))} disabled={index === config.topics.length - 1} aria-label={`Move ${topic.label} down`}>↓</button>
                    <button type="button" className="admin-small-button" onClick={() => setConfig(previous => ({ ...previous, topics: previous.topics.filter(item => item.id !== topic.id) }))}>Remove</button>
                  </div>
                </div>
                <div className="prime-nav-topic-toggles">
                  <label><input type="checkbox" checked={topic.active} onChange={event => updateTopic(topic.id, { active: event.target.checked })} /> Active</label>
                  <label><input type="checkbox" checked={topic.showInHeader} onChange={event => updateTopic(topic.id, { showInHeader: event.target.checked })} /> Show in header</label>
                  <label><input type="checkbox" checked={topic.showInFooter} onChange={event => updateTopic(topic.id, { showInFooter: event.target.checked })} /> Show in footer</label>
                </div>
                <div className="prime-nav-subtopics">
                  <strong>Subtopics</strong>
                  {topic.children.map((child, childIndex) => (
                    <div className="prime-nav-subtopic-row" key={child.id}>
                      <input aria-label={`Subtopic name under ${topic.label}`} value={child.label} maxLength={60} onChange={event => updateChild(topic.id, child.id, { label: event.target.value })} />
                      <label><input type="checkbox" checked={child.active} onChange={event => updateChild(topic.id, child.id, { active: event.target.checked })} /> Active</label>
                      <div className="prime-nav-topic-actions">
                        <button type="button" className="admin-small-button" onClick={() => updateTopic(topic.id, { children: moveItem(topic.children, childIndex, -1) })} disabled={childIndex === 0} aria-label={`Move ${child.label} up`}>↑</button>
                        <button type="button" className="admin-small-button" onClick={() => updateTopic(topic.id, { children: moveItem(topic.children, childIndex, 1) })} disabled={childIndex === topic.children.length - 1} aria-label={`Move ${child.label} down`}>↓</button>
                        <button type="button" className="admin-small-button" onClick={() => updateTopic(topic.id, { children: topic.children.filter(item => item.id !== child.id) })}>Remove</button>
                      </div>
                    </div>
                  ))}
                  <button type="button" className="admin-button admin-light" onClick={() => addChild(topic.id)} disabled={topic.children.length >= 40}>+ Add subtopic</button>
                </div>
              </article>
            ))}
            {config.topics.length === 0 && <p className="prime-nav-empty">No topics yet. Add a main topic to begin building the public navigation.</p>}
          </div>
        </section>

        <section className="admin-panel prime-nav-panel">
          <div className="prime-nav-panel-heading"><div><h4>Bottom legal links</h4><p>These links appear in the footer's final strip. Keep them pointed at public policy pages.</p></div></div>
          <div className="prime-nav-link-editor">
            {config.legalLinks.map(item => (
              <div className="prime-nav-link-row" key={item.id}>
                <label>Link label<input value={item.label} maxLength={80} onChange={event => updateConfig({ legalLinks: config.legalLinks.map(link => link.id === item.id ? { ...link, label: event.target.value } : link) })} /></label>
                <label>Destination URL<input value={item.url} maxLength={500} onChange={event => updateConfig({ legalLinks: config.legalLinks.map(link => link.id === item.id ? { ...link, url: event.target.value } : link) })} /></label>
                <label className="prime-nav-checkbox"><input type="checkbox" checked={Boolean(item.enabled)} onChange={event => updateConfig({ legalLinks: config.legalLinks.map(link => link.id === item.id ? { ...link, enabled: event.target.checked } : link) })} /> Show publicly</label>
                <button type="button" className="admin-small-button" onClick={() => updateConfig({ legalLinks: config.legalLinks.filter(link => link.id !== item.id) })}>Remove</button>
              </div>
            ))}
          </div>
          <button type="button" className="admin-button admin-light" onClick={() => updateConfig({ legalLinks: [...config.legalLinks, { id: makeId('legal'), label: 'New policy link', url: '/contact/', enabled: true }] })} disabled={config.legalLinks.length >= 12}>+ Add legal link</button>
        </section>

        <div className="prime-nav-save-row">
          <p>Public changes are visible to visitors after saving. Administrator access and private newsroom settings are not included in this configuration.</p>
          <button type="submit" className="admin-button admin-primary" disabled={loading || saving || Boolean(loadError)}>{saving ? 'Saving…' : 'Save Header & Footer'}</button>
        </div>
      </form>
      {loading && <p role="status">Loading public navigation settings…</p>}
    </div>
  )
}
