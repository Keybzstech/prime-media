import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'

const dateLabel = value => {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

const titleCase = value => String(value || '').replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase())
const statusStyle = status => ({
  display: 'inline-flex',
  alignItems: 'center',
  borderRadius: 999,
  padding: '4px 9px',
  fontSize: 11,
  fontWeight: 800,
  background: status === 'accepted' ? '#e8f7ef' : status === 'pending' ? '#fff6df' : status === 'revoked' ? '#fdecef' : '#edf1f5',
  color: status === 'accepted' ? '#146c43' : status === 'pending' ? '#8a5b00' : status === 'revoked' ? '#a61e32' : '#526174',
})

export default function StaffInvitationManager({ notify = () => {}, onChanged = () => {} }) {
  const [invitations, setInvitations] = useState([])
  const [filter, setFilter] = useState('pending')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const { data, error: requestError } = await supabase.functions.invoke('admin-manage-staff', {
        body: { action: 'list_invitations' },
      })
      if (requestError) {
        let message = requestError.message || 'Could not load invitations.'
        try {
          const details = await requestError.context?.clone?.().json()
          if (details?.error) message = details.error
        } catch { /* retain provider message */ }
        throw new Error(message)
      }
      if (data?.ok !== true || !Array.isArray(data.invitations)) {
        throw new Error(data?.error || 'The server returned an invalid invitation list.')
      }
      setInvitations(data.invitations)
    } catch (loadError) {
      setError(loadError?.message || 'Could not load invitations.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const visible = useMemo(() => {
    return invitations.filter(item => filter === 'all' || item.status === filter)
  }, [invitations, filter])

  async function revoke(invitation) {
    if (!invitation?.id || invitation.status !== 'pending' || busyId) return
    const reason = window.prompt(
      `Reason for revoking the invitation sent to ${invitation.email || 'this address'} (1–500 characters):`,
    )
    if (reason === null) return
    const cleanReason = reason.trim()
    if (!cleanReason || cleanReason.length > 500) {
      notify('Enter a revocation reason between 1 and 500 characters.', 'error')
      return
    }

    setBusyId(invitation.id)
    try {
      const { data, error: requestError } = await supabase.functions.invoke('admin-manage-staff', {
        body: { action: 'revoke_invitation', invitation_id: invitation.id, reason: cleanReason },
      })
      if (requestError) {
        let message = requestError.message || 'Could not revoke the invitation.'
        try {
          const details = await requestError.context?.clone?.json()
          if (details?.error) message = details.error
        } catch { /* retain provider message */ }
        throw new Error(message)
      }
      if (data?.ok !== true) throw new Error(data?.error || 'The server did not confirm revocation.')
      notify(data.message || 'Invitation revoked.')
      await load()
      await Promise.resolve(onChanged()).catch(() => {})
    } catch (revokeError) {
      notify(revokeError?.message || 'Could not revoke the invitation.', 'error')
      await load()
      await Promise.resolve(onChanged()).catch(() => {})
    } finally {
      setBusyId('')
    }
  }

  return (
    <section className="admin-panel" style={{ marginTop: 22 }}>
      <div className="admin-panel-heading" style={{ alignItems: 'center' }}>
        <div>
          <h3>Staff invitations</h3>
          <p>Track delivery, expiry and acceptance. Revoking an invitation does not suspend an existing account.</p>
        </div>
        <button type="button" className="admin-button admin-light" onClick={load} disabled={loading || Boolean(busyId)}>
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 16 }}>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', color: '#64748b', fontSize: 13, fontWeight: 700 }}>
          Status
          <select value={filter} onChange={event => setFilter(event.target.value)}
            style={{ minHeight: 38, border: '1px solid #dce3ec', borderRadius: 8, padding: '6px 10px', background: '#fff', color: '#172338' }}>
            <option value="pending">Pending</option>
            <option value="accepted">Accepted</option>
            <option value="expired">Expired</option>
            <option value="revoked">Revoked</option>
            <option value="all">All invitations</option>
          </select>
        </label>
        <span className="admin-muted">{visible.length} shown · {invitations.filter(i => i.status === 'pending').length} pending</span>
      </div>

      {error && <p className="admin-alert admin-alert-error" role="alert">{error}</p>}
      {loading ? (
        <p className="admin-muted" role="status">Loading invitation history…</p>
      ) : visible.length === 0 ? (
        <p className="admin-muted">No {filter === 'all' ? '' : `${filter} `}invitations found.</p>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Email</th>
                <th>Role</th>
                <th>Account</th>
                <th>Status</th>
                <th>Invited</th>
                <th>Expires</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(invitation => (
                <tr key={invitation.id}>
                  <td><strong>{invitation.email || '—'}</strong></td>
                  <td>{titleCase(invitation.role)}</td>
                  <td>{invitation.account_was_existing ? 'Existing' : 'New'}</td>
                  <td><span style={statusStyle(invitation.status)}>{titleCase(invitation.status)}</span></td>
                  <td>{dateLabel(invitation.invited_at)}</td>
                  <td>{dateLabel(invitation.expires_at)}</td>
                  <td>
                    {invitation.status === 'pending' ? (
                      <button type="button" className="admin-small-button" disabled={Boolean(busyId)}
                        onClick={() => revoke(invitation)}>
                        {busyId === invitation.id ? 'Revoking…' : 'Revoke'}
                      </button>
                    ) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
