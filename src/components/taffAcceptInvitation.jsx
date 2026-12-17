// THE PRIME MEDIA — Part 2 Step 8
// Professional staff password setup. Never display a member's email on this page.
// Note: a Supabase session alone is NOT proof of an invitation. Invitation-only
// enforcement must be implemented with the staff-invitation backend before rollout.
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
  const [session, setSession] = useState(null)
  const [checking, setChecking] = useState(true)
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [completed, setCompleted] = useState(false)

  useEffect(() => {
    let active = true
    if (!supabase) {
      setNotice('Staff account setup is temporarily unavailable. Contact the newsroom administrator.')
      setChecking(false)
      return undefined
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!active) return
      setSession(next)
      setChecking(false)
    })

    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return
      if (error) setNotice('We could not verify your sign-in session. Please request a fresh invitation link.')
      setSession(data?.session || null)
      setChecking(false)
    }).catch(() => {
      if (active) {
        setNotice('Unable to check account setup. Please try again.')
        setChecking(false)
      }
    })

    return () => { active = false; subscription.unsubscribe() }
  }, [])

  async function savePassword(event) {
    event.preventDefault()
    if (busy || !session?.user || completed) return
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
      setCompleted(true)
      setPassword('')
      setConfirmation('')
      setNotice('Your password has been saved successfully.')
    } catch (error) {
      setNotice(error?.message || 'Unable to save your password. Contact the administrator for a fresh invitation.')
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
            <h1 id="staff-setup-title" style={{ fontSize: 'clamp(27px, 5vw, 34px)', lineHeight: 1.16, color: navy, margin: '10px 0 12px', letterSpacing: '-.035em' }}>Set up your staff account</h1>
            <p style={{ margin: 0, color: '#52647d', lineHeight: 1.7, fontSize: 15 }}>Create a secure password to access The Prime Media's editorial workspace. Your role and permissions are managed by the newsroom administrator.</p>
          </div>
          {checking ? (
            <p role="status" style={{ color: '#52647d' }}>Checking your account session…</p>
          ) : completed ? (
            <div role="status" style={{ background: '#effaf2', border: '1px solid #b7e4c7', borderRadius: 12, padding: 18 }}>
              <strong style={{ color: '#166534' }}>Account setup complete</strong>
              <p style={{ margin: '10px 0 18px', color: navy }}>{notice}</p>
              <a href="/admin" style={{ color: brand, fontWeight: 700 }}>Continue to staff sign-in</a>
            </div>
          ) : !session?.user ? (
            <div role="alert" style={{ padding: 18, borderRadius: 12, background: '#fff7ed', border: '1px solid #fed7aa', color: '#78350f' }}>
              <strong>Invitation session required</strong>
              <p style={{ lineHeight: 1.6, margin: '8px 0 16px' }}>{notice || 'Open the link sent to you by the newsroom administrator. If it has expired, request a new invitation.'}</p>
              <a href="/" style={{ color: brand, fontWeight: 700 }}>Return to The Prime Media</a>
            </div>
          ) : (
            <form onSubmit={savePassword} style={{ display: 'grid', gap: 18 }}>
              <div style={{ background: '#f4f7fb', padding: '12px 15px', borderRadius: 10, color: '#52647d', fontSize: 13, lineHeight: 1.6 }}>
                For your security, account details are not displayed here. If you opened this page while already signed in, do not change your password unless you intend to update that account.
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
                {busy ? 'Saving securely…' : 'Save password securely'}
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
