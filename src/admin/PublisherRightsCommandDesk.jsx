import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'

const COMMANDS = [
  ['ENABLE_FEED_INTAKE', 'Enable RSS feed intake'],
  ['DISABLE_FEED_INTAKE', 'Disable RSS feed intake'],
  ['GRANT_CONTENT_REUSE', 'Grant content reuse for original reporting'],
  ['REVOKE_CONTENT_REUSE', 'Revoke content reuse'],
  ['GRANT_FULL_TEXT_RESEARCH', 'Grant full-text research extraction'],
  ['REVOKE_FULL_TEXT_RESEARCH', 'Revoke full-text research extraction'],
  ['GRANT_IMAGE_REUSE', 'Grant publisher-feed image reuse'],
  ['REVOKE_IMAGE_REUSE', 'Revoke publisher-feed image reuse'],
  ['GRANT_COMMERCIAL_REUSE', 'Grant commercial reuse'],
  ['REVOKE_COMMERCIAL_REUSE', 'Revoke commercial reuse'],
  ['REVOKE_ALL', 'Revoke all permissions and disable intake']
]
const LICENSES = [
  ['none', 'No licence selected'],
  ['publisher_permission', 'Publisher permission (admin command)'],
  ['public_domain', 'Public domain (label only)'],
  ['cc_by', 'CC BY (label only)'],
  ['cc_by_sa', 'CC BY-SA (label only)'],
  ['custom', 'Custom / other (label only)']
]

export default function PublisherRightsCommandDesk({ source, onComplete }) {
  const [command, setCommand] = useState('ENABLE_FEED_INTAKE')
  const [license, setLicense] = useState('none')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [audit, setAudit] = useState([])

  const loadAudit = useCallback(async () => {
    const { data, error } = await supabase
      .from('newsroom_publisher_rights_audit')
      .select('id,command,permission_changed,old_state,new_state,licence_label,created_at,actor_user_id')
      .eq('source_id', source.id)
      .order('created_at', { ascending: false })
      .limit(8)
    if (error) throw error
    setAudit(data || [])
  }, [source.id])

  useEffect(() => { loadAudit().catch(error => setNotice(`Audit history unavailable: ${error.message}`)) }, [loadAudit])

  async function execute() {
    if (busy) return
    const selected = COMMANDS.find(([value]) => value === command)
    const confirmed = window.confirm(`Execute ${selected?.[1] || command} for ${source.name}? This changes Prime Media's internal operational permission only. It does not establish independent legal authorization.`)
    if (!confirmed) return
    setBusy(true)
    setNotice('')
    try {
      const { data, error } = await supabase.rpc('newsroom_publisher_rights_command', {
        p_source_id: source.id,
        p_command: command,
        p_license_label: license === 'none' ? null : license
      })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.error || 'The server did not confirm the command.')
      setNotice(`${data.command} completed. ${data.rights_notice || 'Operational permission updated.'}`)
      await loadAudit()
      await onComplete?.()
    } catch (error) {
      setNotice(`Command failed: ${error.message}`)
    } finally { setBusy(false) }
  }

  const state = source
  return (
    <section aria-label={`Publisher rights commands for ${source.name}`} style={{ display: 'grid', gap: 9, padding: 13, border: '1px solid #cbd5e1', borderRadius: 10, background: '#f8fafc' }}>
      <div>
        <strong>Publisher rights command desk</strong>
        <p style={{ margin: '4px 0', fontSize: 12, color: '#475569' }}>Issue an explicit command. No contracts, evidence documents, proof uploads or licence URLs are requested.</p>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', gap: 9 }}>
        <label style={{ display: 'grid', gap: 5, fontSize: 13 }}>Command
          <select value={command} disabled={busy} onChange={event => setCommand(event.target.value)} style={{ padding: 9, border: '1px solid #cbd5e1', borderRadius: 7 }}>
            {COMMANDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label style={{ display: 'grid', gap: 5, fontSize: 13 }}>Optional licence label
          <select value={license} disabled={busy} onChange={event => setLicense(event.target.value)} style={{ padding: 9, border: '1px solid #cbd5e1', borderRadius: 7 }}>
            {LICENSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      <div style={{ fontSize: 12, color: '#334155', overflowWrap: 'anywhere' }}>
        <strong>Command preview:</strong> {command} — {source.name}. Licence: {license === 'none' ? 'none selected' : license}.
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(145px,1fr))', gap: 6, fontSize: 12 }}>
        <span>Feed intake: <b>{state.enabled && state.usage_permission === 'approved' ? 'enabled' : 'disabled'}</b></span>
        <span>Content reuse: <b>{state.content_reuse_allowed ? 'granted' : 'not granted'}</b></span>
        <span>Full-text research: <b>{state.full_text_research_allowed ? 'granted' : 'not granted'}</b></span>
        <span>Image reuse: <b>{state.image_reuse_allowed ? 'granted' : 'not granted'}</b></span>
        <span>Commercial reuse: <b>{state.commercial_republication_allowed ? 'granted' : 'not granted'}</b></span>
      </div>
      <div style={{ padding: 9, background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 7, fontSize: 12, color: '#7c2d12' }}>
        <strong>Admin-granted operational permission</strong> is separate from <strong>legal rights independently verified</strong>. A command does not certify a publisher's legal authority or create a licence. Existing strict evidence, attribution, image storage and publication gates remain in force.
      </div>
      <div><button type="button" className="admin-button admin-primary" disabled={busy} onClick={execute}>{busy ? 'Executing…' : 'Execute publisher command'}</button></div>
      {notice && <p role="status" aria-live="polite" style={{ margin: 0, fontSize: 12, overflowWrap: 'anywhere' }}>{notice}</p>}
      <details>
        <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Recent command audit ({audit.length})</summary>
        {audit.length ? <div style={{ display: 'grid', gap: 7, marginTop: 8 }}>{audit.map(entry => <div key={entry.id} style={{ padding: 8, background: 'white', border: '1px solid #e2e8f0', borderRadius: 7, fontSize: 11 }}>
          <strong>{entry.command}</strong> · {entry.permission_changed}<br />
          {new Date(entry.created_at).toLocaleString()} · Actor {entry.actor_user_id}<br />
          Licence label: {entry.licence_label || 'none'}
        </div>)}</div> : <p style={{ fontSize: 12, color: '#64748b' }}>No commands recorded for this publisher yet.</p>}
      </details>
    </section>
  )
}
