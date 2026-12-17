import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'

// These keys match the existing newsroom_staff_permissions_list / _set RPCs.
const PERMISSIONS = [
  ['create_articles', 'Create articles', 'Write new article drafts'],
  ['edit_articles', 'Edit articles', 'Edit drafts permitted by article security rules'],
  ['review_articles', 'Review articles', 'Review submissions and request changes'],
  ['approve_articles', 'Approve articles', 'Approve content for publication'],
  ['schedule_articles', 'Schedule articles', 'Set future publication times'],
  ['publish_articles', 'Publish articles', 'Publish approved content']
]

const humanize = key => key.replaceAll('_', ' ')
const staffLabel = person => person.email || person.display_name || 'Staff account (email unavailable)'


const DELEGATION_GROUPS = [
  { title: 'Newsroom operations', items: [
    ['can_assign_tasks', 'Assign article tasks'],
    ['can_manage_staff_permissions', 'Manage Writer/Editor permissions'],
    ['can_view_all_tasks', 'View all assignment tasks']
  ] },
  { title: 'Permission-grant ceilings', items: [
    ['can_grant_create_articles', 'Grant/revoke article creation'],
    ['can_grant_edit_articles', 'Grant/revoke article editing'],
    ['can_grant_review_articles', 'Grant/revoke editorial review'],
    ['can_grant_approve_articles', 'Grant/revoke article approval'],
    ['can_grant_schedule_articles', 'Grant/revoke scheduling'],
    ['can_grant_publish_articles', 'Grant/revoke publication']
  ] }
]

export default function StaffPermissions({ currentUserId, canManage = true, isAdmin = false }) {
  const [staff, setStaff] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState('')
  const [message, setMessage] = useState(null)
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [delegations, setDelegations] = useState([])
  const [delegationSaving, setDelegationSaving] = useState('')
  const [access, setAccess] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setMessage(null)
    try {
      const [staffResult, accessResult] = await Promise.all([
        supabase.rpc('newsroom_staff_permissions_list'),
        supabase.rpc('prime_newsroom_my_access')
      ])
      if (staffResult.error) throw staffResult.error
      if (accessResult.error) throw accessResult.error
      setStaff(Array.isArray(staffResult.data) ? staffResult.data : [])
      setAccess(accessResult.data || null)
      if (isAdmin) {
        const { data: delegationRows, error: delegationError } = await supabase.rpc('prime_newsroom_staff_delegations_list')
        if (delegationError) throw delegationError
        setDelegations(Array.isArray(delegationRows) ? delegationRows : [])
      }
    } catch (error) {
      setMessage({ type: 'error', text: error?.message || 'Could not load staff permissions.' })
    } finally {
      setLoading(false)
    }
  }, [isAdmin])

  useEffect(() => { load() }, [load])

  const filteredStaff = useMemo(() => {
    const text = query.trim().toLowerCase()
    return staff.filter(person => {
      const matchesRole = roleFilter === 'all' || person.role === roleFilter
      const matchesText = !text ||
        String(person.email || '').toLowerCase().includes(text) ||
        String(person.role || '').toLowerCase().includes(text)
      return matchesRole && matchesText
    })
  }, [staff, query, roleFilter])

  const countByRole = useMemo(() => ({
    admin: staff.filter(person => person.role === 'admin').length,
    editor: staff.filter(person => person.role === 'editor').length,
    writer: staff.filter(person => person.role === 'writer').length,
    subadmin: staff.filter(person => person.role === 'subadmin').length
  }), [staff])

  async function setPermission(person, permission, allowed) {
    const grantCapability = `can_grant_${permission}`
    if (!canManage || (!isAdmin && access?.[grantCapability] !== true) || loading || saving || person.role === 'admin' || person.role === 'subadmin' || person.user_id === currentUserId) return

    const key = `${person.user_id}:${permission}`
    setSaving(key)
    setMessage(null)

    try {
      const { data, error } = await supabase.rpc('newsroom_staff_permissions_set', {
        p_user_id: person.user_id,
        p_permission: permission,
        p_allowed: allowed
      })
      if (error) throw error
      if (data?.ok === false) throw new Error(data?.error || 'The permission change was not accepted.')

      setStaff(rows => rows.map(row =>
        row.user_id === person.user_id ? { ...row, [permission]: allowed } : row
      ))
      setMessage({
        type: 'success',
        text: `${staffLabel(person)}: ${humanize(permission)} ${allowed ? 'enabled' : 'disabled'}.`
      })
    } catch (error) {
      // No optimistic update: only a database-confirmed change updates the checkbox.
      setMessage({ type: 'error', text: error?.message || 'Could not save permission.' })
    } finally {
      setSaving('')
    }
  }

  async function setDelegation(person, capability, allowed) {
    if (!isAdmin || delegationSaving) return
    const key = `${person.user_id}:${capability}`
    const next = { ...person, [capability]: allowed }
    if (capability === 'can_manage_staff_permissions' && !allowed) {
      for (const key of PERMISSIONS.map(([permission]) => `can_grant_${permission}`)) next[key] = false
    }
    setDelegationSaving(key)
    setMessage(null)
    try {
      const { data, error } = await supabase.rpc('prime_newsroom_set_subadmin_delegation_v2', {
        p_user_id: person.user_id,
        p_can_assign_tasks: Boolean(next.can_assign_tasks),
        p_can_manage_staff_permissions: Boolean(next.can_manage_staff_permissions),
        p_can_view_all_tasks: Boolean(next.can_view_all_tasks),
        p_can_grant_create_articles: Boolean(next.can_grant_create_articles),
        p_can_grant_edit_articles: Boolean(next.can_grant_edit_articles),
        p_can_grant_review_articles: Boolean(next.can_grant_review_articles),
        p_can_grant_approve_articles: Boolean(next.can_grant_approve_articles),
        p_can_grant_schedule_articles: Boolean(next.can_grant_schedule_articles),
        p_can_grant_publish_articles: Boolean(next.can_grant_publish_articles)
      })
      if (error) throw error
      if (data?.ok !== true) throw new Error('The delegation change was not confirmed.')
      setDelegations(rows => rows.map(row => row.user_id === person.user_id ? next : row))
      setMessage({ type: 'success', text: `Delegated access updated for ${staffLabel(person)}.` })
    } catch (error) {
      setMessage({ type: 'error', text: error?.message || 'Could not update delegated access.' })
    } finally {
      setDelegationSaving('')
    }
  }

  return (
    <section className="admin-panel" style={{ padding: 24 }}>
      <div className="admin-panel-heading">
        <div>
          <h3>Staff permissions</h3>
          <p>Control article capabilities and delegated newsroom responsibilities.</p>
        </div>
        <button
          type="button"
          className="admin-button admin-light"
          onClick={load}
          disabled={loading || Boolean(saving)}
        >
          {loading ? 'Loading…' : '↻ Refresh'}
        </button>
      </div>

      <p className="admin-muted" style={{ margin: '14px 0' }}>
        Changes save immediately in Supabase. Administrator permissions are locked.
        Published articles must be returned to Draft before permanent deletion.
      </p>

      {message && (
        <div
          className={`admin-alert admin-alert-${message.type}`}
          role={message.type === 'error' ? 'alert' : 'status'}
          style={{ marginBottom: 16 }}
        >
          {message.text}
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <input
          type="search"
          className="admin-input"
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="Search staff email or role…"
          aria-label="Search staff"
          style={{ flex: '1 1 220px', minWidth: 180, padding: '11px 12px', border: '1px solid #cbd5e1', borderRadius: 8 }}
        />
        <select
          value={roleFilter}
          onChange={event => setRoleFilter(event.target.value)}
          aria-label="Filter staff by role"
          style={{ padding: '11px 12px', border: '1px solid #cbd5e1', borderRadius: 8 }}
        >
          <option value="all">All roles</option>
          <option value="admin">Administrators</option>
          <option value="editor">Editors</option>
          <option value="writer">Writers</option>
          <option value="subadmin">Subadmins</option>
        </select>
      </div>

      <p className="admin-muted" style={{ margin: '0 0 16px' }}>
        {staff.length} accounts · {countByRole.admin} admins · {countByRole.subadmin} subadmins · {countByRole.editor} editors · {countByRole.writer} writers
      </p>

      {isAdmin && (
        <section style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 18, marginBottom: 18 }}>
          <h4 style={{ marginTop: 0 }}>Subadmin delegated access</h4>
          <p className="admin-muted">Grant only the responsibilities each Subadmin needs. Permission-grant ceilings are separate from task assignment and staff-management access. These controls never grant the Admin role.</p>
          {delegations.length === 0 ? <p className="admin-muted">No Subadmin accounts are currently registered.</p> : delegations.map(person => (
            <article key={person.user_id} style={{ borderTop: '1px solid #e2e8f0', padding: '14px 0' }}>
              <strong className="staff-account-name">{staffLabel(person)}</strong>
              {DELEGATION_GROUPS.map(group => (
                <div key={group.title} style={{ marginTop: 14 }}>
                  <h5 style={{ margin: '0 0 9px', color: '#334155' }}>{group.title}</h5>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(230px,1fr))', gap: 12 }}>
                    {group.items.map(([capability, label]) => (
                      <label key={capability} style={{ display: 'flex', gap: 9, alignItems: 'center' }}>
                        <input type="checkbox" checked={Boolean(person[capability])} disabled={Boolean(delegationSaving) || (capability.startsWith('can_grant_') && !person.can_manage_staff_permissions)} onChange={event => setDelegation(person, capability, event.target.checked)} />
                        <span>{label}{delegationSaving === `${person.user_id}:${capability}` ? ' · Saving…' : ''}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </article>
          ))}
        </section>
      )}

      {loading ? (
        <p role="status">Loading staff permissions…</p>
      ) : staff.length === 0 ? (
        <p>No staff accounts were returned. Check the message above or refresh.</p>
      ) : filteredStaff.length === 0 ? (
        <p>No staff members match your search.</p>
      ) : (
        <div style={{ display: 'grid', gap: 14 }}>
          {filteredStaff.map(person => {
            const locked = person.role === 'admin' || (person.role === 'subadmin' && !isAdmin) || person.user_id === currentUserId || !canManage
            return (
              <article
                key={person.user_id}
                style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 18 }}
              >
                <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', flexWrap: 'wrap', marginBottom: 14 }}>
                  <div>
                    <strong className="staff-account-name">{staffLabel(person)}</strong>
                    <p className="admin-muted" style={{ margin: '4px 0 0' }}>
                      Role: {person.role || 'writer'}{locked ? ' · Permissions locked' : ''}
                    </p>
                  </div>
                  <span className="admin-muted" style={{ fontSize: 13 }}>
                    {PERMISSIONS.filter(([permission]) => Boolean(person[permission])).length} / {PERMISSIONS.length} enabled
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
                  {PERMISSIONS.map(([permission, label, description]) => {
                    const key = `${person.user_id}:${permission}`
                    const busy = saving === key
                    const delegated = isAdmin || access?.[`can_grant_${permission}`] === true
                    const permissionLocked = locked || !delegated
                    return (
                      <label
                        key={permission}
                        style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: permissionLocked ? 'not-allowed' : 'pointer', opacity: permissionLocked ? 0.72 : 1 }}
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(person[permission])}
                          disabled={permissionLocked || loading || Boolean(saving)}
                          onChange={event => setPermission(person, permission, event.target.checked)}
                          style={{ marginTop: 4 }}
                        />
                        <span>
                          <strong style={{ display: 'block', fontWeight: 600 }}>{label}{busy ? ' · Saving…' : ''}</strong>
                          <small className="admin-muted">{description}</small>
                          {!delegated && !isAdmin && <small className="admin-muted" style={{ display: 'block' }}>Not included in your Admin-approved delegation</small>}
                        </span>
                      </label>
                    )
                  })}
                </div>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
