// Prime Media — staff invitation acceptance.
// New accounts verify an Auth invite and set a password.
// Existing accounts verify a one-time sign-in link and explicitly accept;
// their current password and permissions are not changed.
import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'

const brand = '#b5121b'
const navy = '#13233a'
const inputStyle = {
  boxSizing: 'border-box', display: 'block', width: '100%', minHeight: 52,
  padding: '12px 15px', background: '#fff', color: navy,
  border: '1px solid #cbd5e1', borderRadius: 10, fontSize: 16,
}

export default function StaffAcceptInvitation() {
  const [eligible, setEligible] = useState(false)
  const [invitationKind, setInvitationKind] = useState(null)
  const [checking, setChecking] = useState(true)
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [completed, setCompleted] = useState(false)

  useEffect(() => {
    let active = true

    const verifyInvitation = async () => {
      if (!supabase) throw new Error('Account setup is unavailable. Contact the newsroom administrator.')

      const query = new URLSearchParams(window.location.search)
      const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ''))
      const invitationType = query.get('type') || fragment.get('type')
      const tokenHash = query.get('token_hash')
      const accessToken = fragment.get('access_token')
      const refreshToken = fragment.get('refresh_token')

      if (!['invite', 'magiclink', 'signup'].includes(invitationType || '') ||
          !(tokenHash || (accessToken && refreshToken))) {
        throw new Error('Open the original staff invitation email link. Signing in normally does not activate this page.')
      }

      let verifiedUser = null
      if (tokenHash) {
        const { data, error } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: invitationType,
        })
        if (error || !data?.session?.user) throw error || new Error('The invitation link could not be verified.')
        verifiedUser = data.session.user
      } else {
        const { data, error } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        })
        if (error || !data?.user) throw error || new Error('The invitation session could not be verified.')
        verifiedUser = data.user
      }

      const { data: identity, error: identityError } = await supabase.auth.getUser()
      if (identityError || !identity?.user || identity.user.id !== verifiedUser.id) {
        throw identityError || new Error('Invitation account verification failed.')
      }

      if (invitationType === 'invite' && !identity.user.invited_at) {
        throw new Error('This account does not have a valid new-staff invitation.')
      }

      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', verifiedUser.id)
        .maybeSingle()

      if (profileError || profile?.role === 'admin' ||
          (profile?.role && !['writer', 'editor', 'subadmin'].includes(profile.role))) {
        throw new Error('This account is not eligible to accept a newsroom staff invitation.')
      }

      const { data: pendingInvitation, error: pendingError } = await supabase.rpc('staff_check_pending_invitation')
      if (pendingError || pendingInvitation !== true) {
        throw pendingError || new Error('No matching, unexpired staff invitation was found.')
      }

      const { data: kind, error: kindError } = await supabase.rpc('staff_pending_invitation_kind')
      if (kindError || !['new', 'existing'].includes(kind)) throw kindError || new Error('Could not verify invitation type.')
      window.history.replaceState(window.history.state, '', window.location.pathname)
      if (active) {
        setInvitationKind(kind)
        setEligible(true)
      }
    }

    verifyInvitation()
      .catch(error => {
        if (!active) return
        setNotice(error?.message || 'Invitation verification failed. Request a fresh email invitation.')
      })
      .finally(() => { if (active) setChecking(false) })

    return () => { active = false }
  }, [])

  async function completeAcceptance() {
    const { data, error } = await supabase.rpc('staff_mark_invitation_accepted')
    if (error || data?.ok !== true) {
      throw error || new Error('The invitation acceptance was not confirmed. Contact the newsroom administrator.')
    }
    setCompleted(true)
    setEligible(false)
    setPassword('')
    setConfirmation('')
    setNotice(`Your staff account is ready. Assigned role: ${data.role || 'staff'}.`)
  }

  async function savePassword(event) {
    event.preventDefault()
    if (busy || !eligible || invitationKind !== 'new' || completed) return
    if (password.length < 12) {
      setNotice('Create a password with at least 12 characters.')
      return
    }
    if (password !== confirmation) {
      setNotice('The two passwords do not match. Please check and try again.')
      return
    }

    setBusy(true)
    setNotice('')
    try {
      const { error } = await supabase.auth.updateUser({ password })
      if (error) throw error
      await completeAcceptance()
    } catch (error) {
      setNotice(error?.message || 'Unable to complete staff account setup. Request administrator assistance.')
    } finally {
      setBusy(false)
    }
  }

  async function acceptExistingAccount() {
    if (busy || !eligible || invitationKind !== 'existing' || completed) return
    setBusy(true)
    setNotice('')
    try {
      await completeAcceptance()
    } catch (error) {
      setNotice(error?.message || 'Unable to accept the staff invitation. Contact the administrator.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main style={{ minHeight: '100vh', padding: '48px 18px', background: '#eef2f7', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'inherit' }}>
      <section aria-labelledby="staff-setup-title" style={{ width: '100%', maxWidth: 510, overflow: 'hidden', background: '#fff', border: '1px solid #e2e8f0', borderRadius: 18, boxShadow: '0 18px 55px rgba(16,32,57,.10)' }}>
        <div style={{ height: 6, background: brand }} />
        <div style={{ padding: '34px clamp(24px, 5vw, 42px) 28px' }}>
          <a href="/" style={{ display: 'inline-flex', alignItems: 'center', gap: 12, color: navy, textDecoration: 'none' }}>
            <span aria-hidden="true" style={{ width: 5, height: 30, borderRadius: 4, background: brand }} />
            <span style={{ fontFamily: 'Georgia, serif', fontSize: 23, fontWeight: 800, letterSpacing: '-.03em' }}>THE PRIME MEDIA</span>
          </a>
          <div style={{ marginTop: 34, marginBottom: 28 }}>
            <span style={{ fontWeight: 800, letterSpacing: '.1em', color: brand, fontSize: 12, textTransform: 'uppercase' }}>Newsroom access</span>
            <h1 id="staff-setup-title" style={{ fontSize: 'clamp(27px, 5vw, 34px)', lineHeight: 1.16, color: navy, margin: '10px 0 12px', letterSpacing: '-.035em' }}>
              {invitationKind === 'existing' ? 'Accept your staff invitation' : 'Set up your staff account'}
            </h1>
            <p style={{ margin: 0, color: '#52647d', lineHeight: 1.7, fontSize: 15 }}>
              {invitationKind === 'existing'
                ? 'Your existing Prime Media account will keep its current password. Confirm the invitation to apply the role selected by the administrator.'
                : 'Create a secure password to access The Prime Media editorial workspace. Your invited role becomes active after you accept.'}
            </p>
          </div>
          {checking ? (
            <p role="status" style={{ color: '#52647d' }}>Verifying your invitation…</p>
          ) : completed ? (
            <div role="status" style={{ background: '#effaf2', border: '1px solid #b7e4c7', borderRadius: 12, padding: 18 }}>
              <strong style={{ color: '#166534' }}>Invitation accepted</strong>
              <p style={{ margin: '10px 0 18px', color: navy }}>{notice}</p>
              <a href="/admin" style={{ color: brand, fontWeight: 700 }}>Continue to the newsroom</a>
            </div>
          ) : !eligible ? (
            <div role="alert" style={{ padding: 18, borderRadius: 12, background: '#fff7ed', border: '1px solid #fed7aa', color: '#78350f' }}>
              <strong>Valid staff invitation required</strong>
              <p style={{ lineHeight: 1.6, margin: '8px 0 16px' }}>{notice || 'Open the invitation email link. If it has expired, contact your newsroom administrator.'}</p>
              <a href="/" style={{ color: brand, fontWeight: 700 }}>Return to The Prime Media</a>
            </div>
          ) : invitationKind === 'existing' ? (
            <div style={{ display: 'grid', gap: 16 }}>
              <div style={{ background: '#f4f7fb', padding: '14px 15px', borderRadius: 10, color: '#52647d', fontSize: 13, lineHeight: 1.6 }}>
                Your account and existing permissions remain unchanged until you confirm. Acceptance applies the role stated in the invitation.
              </div>
              <button type="button" onClick={acceptExistingAccount} disabled={busy}
                style={{ background: brand, color: '#fff', border: 0, borderRadius: 10, fontWeight: 800, fontSize: 16, padding: '15px 20px', cursor: busy ? 'wait' : 'pointer', opacity: busy ? .75 : 1 }}>
                {busy ? 'Accepting securely…' : 'Accept staff invitation'}
              </button>
              {notice && <p role="alert" style={{ color: '#991b1b', background: '#fef2f2', borderRadius: 8, padding: 12, margin: 0, lineHeight: 1.5 }}>{notice}</p>}
            </div>
          ) : (
            <form onSubmit={savePassword} style={{ display: 'grid', gap: 18 }}>
              <div style={{ background: '#f4f7fb', padding: '12px 15px', borderRadius: 10, color: '#52647d', fontSize: 13, lineHeight: 1.6 }}>
                Your staff invitation has been verified. Your account role becomes active only after setup completes.
              </div>
              <label style={{ display: 'grid', gap: 8, fontWeight: 700, fontSize: 14, color: navy }}>
                Create password
                <input style={inputStyle} type={visible ? 'text' : 'password'} autoComplete="new-password" minLength={12} required value={password} onChange={event => setPassword(event.target.value)} disabled={busy} placeholder="At least 12 characters" />
              </label>
              <label style={{ display: 'grid', gap: 8, fontWeight: 700, fontSize: 14, color: navy }}>
                Confirm password
                <input style={inputStyle} type={visible ? 'text' : 'password'} autoComplete="new-password" minLength={12} required value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={busy} placeholder="Re-enter your password" />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 9, color: '#52647d', fontSize: 14, cursor: 'pointer' }}>
                <input type="checkbox" checked={visible} onChange={event => setVisible(event.target.checked)} disabled={busy} />
                Show passwords
              </label>
              <button type="submit" disabled={busy} style={{ background: brand, color: '#fff', border: 0, borderRadius: 10, fontWeight: 800, fontSize: 16, padding: '15px 20px', cursor: busy ? 'wait' : 'pointer', opacity: busy ? .75 : 1 }}>
                {busy ? 'Saving securely…' : 'Save password and accept invitation'}
              </button>
              {notice && <p role="alert" style={{ color: '#991b1b', background: '#fef2f2', borderRadius: 8, padding: 12, margin: 0, lineHeight: 1.5 }}>{notice}</p>}
            </form>
          )}
          <div style={{ borderTop: '1px solid #e2e8f0', marginTop: 30, paddingTop: 18, fontSize: 12, color: '#64748b', lineHeight: 1.7 }}>
            Protected newsroom access. Never share passwords or invitation links. Need help? Contact your newsroom administrator.
          </div>
        </div>
      </section>
    </main>
  )
}
