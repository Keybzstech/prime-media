// THE PRIME MEDIA — Optional per-source public-wire controls, Admin-only.
// This component is embedded in the existing NewsAutomationManager (not StaffPermissions).
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'

export default function LiveNewsWireSources() {
  const [sources, setSources] = useState([])
  const [busyId, setBusyId] = useState('')
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { data, error } = await supabase
        .from('newsroom_news_sources')
        .select('id,name,usage_permission,enabled,public_wire_enabled')
        .order('name', { ascending: true })
      if (error) throw error
      setSources(data || [])
    } catch (error) {
      setNotice(`Unable to load public news-wire sources: ${error.message}`)
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  async function toggle(source, checked) {
    if (busyId || (checked && (!source.enabled || source.usage_permission !== 'approved'))) return
    setBusyId(source.id)
    setNotice('')
    try {
      const { data, error } = await supabase
        .from('newsroom_news_sources')
        .update({ public_wire_enabled: checked, updated_at: new Date().toISOString() })
        .eq('id', source.id)
        .select('id,public_wire_enabled')
        .single()
      if (error) throw error
      setSources(previous => previous.map(row => row.id === source.id ? { ...row, public_wire_enabled: data.public_wire_enabled } : row))
      setNotice(`${source.name}: ${checked ? 'Public headline links enabled' : 'Public headline links disabled'}.`)
    } catch (error) {
      setNotice(`Could not save ${source.name}: ${error.message}`)
    } finally { setBusyId('') }
  }

  return (
    <section aria-label="Live News Wire publisher controls" style={{ border: '1px solid #dbe3ee', borderRadius: 12, padding: 18, marginTop: 26, display: 'grid', gap: 12 }}>
      <div><h3 style={{ margin: '0 0 5px' }}>Public Live News Wire</h3>
        <p style={{ margin: 0, fontSize: 13, color: '#475569' }}>Choose which approved sources may display external headline links on the public homepage. This does not publish or approve article drafts. Confirm each publisher's linking and display terms before enabling.</p>
      </div>
      <div><button type="button" className="admin-button admin-light" disabled={loading || Boolean(busyId)} onClick={load}>{loading ? 'Loading…' : '↻ Refresh sources'}</button></div>
      {notice && <p role="status" style={{ margin: 0, background: '#eff6ff', padding: 10, borderRadius: 8, overflowWrap: 'anywhere' }}>{notice}</p>}
      {!loading && sources.length === 0 && <p style={{ margin: 0 }}>No sources are registered yet.</p>}
      {sources.map(source => {
        const eligible = source.enabled && source.usage_permission === 'approved'
        const effective = eligible && source.public_wire_enabled
        return (
          <label key={source.id} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', padding: 12, border: '1px solid #e2e8f0', borderRadius: 9 }}>
            <input type="checkbox" checked={Boolean(source.public_wire_enabled)} disabled={Boolean(busyId) || !eligible} onChange={event => toggle(source, event.target.checked)}/>
            <span style={{ flex: '1 1 190px', minWidth: 0 }}><strong>{source.name}</strong><small style={{ display: 'block', color: '#64748b' }}>{eligible ? (effective ? 'Visible on public news wire' : 'Not displayed publicly') : 'Approve and enable this source first'}</small></span>
          </label>
        )
      })}
      <small style={{ color: '#475569' }}>Changes become visible when the public page refreshes its feed (approximately every 60 seconds). The source still must be approved and enabled in the main manager.</small>
    </section>
  )
}
