import { useEffect, useRef, useState } from 'react'
import { supabase, createRecoveryClient } from '../supabaseClient.js'
import { RECOVERY_PATH, readRecoveryLink, passwordIssue, verifyRecovery } from '../lib/passwordRecovery.mjs'
import './NewsroomLogin.css'

// Memoize verification for React StrictMode and remove credentials from the address bar.
let recoveryPromise
function openRecovery() {
  if (recoveryPromise) return recoveryPromise
  const link = readRecoveryLink(window.location)
  if (link.kind === 'request') return Promise.resolve({ mode: 'request' })
  window.history.replaceState(window.history.state, '', RECOVERY_PATH)
  recoveryPromise = (async () => {
    if (link.kind === 'invalid') return { mode: 'invalid' }
    const client = createRecoveryClient()
    if (!client) return { mode: 'invalid' }
    try {
      const account = await verifyRecovery(client.auth, link)
      return { mode: 'change', account, client }
    } catch {
      await client.auth.signOut({ scope: 'local' }).catch(() => {})
      return { mode: 'invalid' }
    }
  })()
  return recoveryPromise
}

export default function NewsroomPasswordReset() {
  const [state, setState] = useState({ mode: 'checking' })
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const pending = useRef(false)
  useEffect(() => { let active = true; openRecovery().then(result => { if (active) setState(result) }); return () => { active = false } }, [])

  async function requestReset(event) {
    event.preventDefault()
    if (pending.current || !supabase) return
    pending.current = true; setBusy(true); setMessage('')
    try {
      await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin + RECOVERY_PATH })
    } catch { /* Do not reveal account existence through the recovery response. */ }
    finally {
      setMessage('If an account exists for this email and recovery is available, a reset link will be sent. Check your inbox and spam folder. If it does not arrive, contact the newsroom administrator.')
      pending.current = false; setBusy(false)
    }
  }
  async function changePassword(event) {
    event.preventDefault()
    if (pending.current || state.mode !== 'change') return
    const issue = passwordIssue(password, confirm)
    if (issue) { setMessage(issue); return }
    pending.current = true; setBusy(true); setMessage('')
    try {
      const identity = await state.client.auth.getUser()
      if (identity.error || identity.data?.user?.id !== state.account.id) throw new Error('The recovery session expired. Request a new link.')
      const { error } = await state.client.auth.updateUser({ password })
      if (error) throw new Error('Password was not changed. Choose a different strong password or request a new link.')
      await state.client.auth.signOut({ scope: 'local' }).catch(() => {})
      // Remove the existing ordinary session only when it belongs to this account.
      const { data } = await supabase.auth.getSession().catch(() => ({}))
      if (data?.session?.user?.id === state.account.id) await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
      setPassword(''); setConfirm(''); setState({ mode: 'done' })
    } catch (error) { setMessage(error.message) }
    finally { pending.current = false; setBusy(false) }
  }
  const change = state.mode === 'change'
  return <main className="pm-recovery-page">
    <section className="pm-recovery-card" aria-labelledby="pm-recovery-title">
      <a className="pm-recovery-brand" href="/">THE PRIME MEDIA</a>
      <h1 id="pm-recovery-title">{change ? 'Create a new password' : state.mode === 'done' ? 'Password updated' : 'Reset your password'}</h1>
      {state.mode === 'checking' && <p role="status">Checking your recovery link...</p>}
      {state.mode === 'invalid' && <p role="alert">This recovery link is invalid or expired. Request a new link below.</p>}
      {state.mode === 'done' && <p role="status">Your password has been changed. Sign in with your new password.</p>}
      {!supabase && <p role="alert">Newsroom authentication is not configured. Contact your administrator.</p>}
      {message && <div className="pm-recovery-message" role="status">{message}</div>}
      {change ? <form onSubmit={changePassword}>
        <p>Resetting the account <strong>{state.account.email}</strong>. Continue only if this is your email address.</p>
        <label>New password<input autoComplete="new-password" type={visible ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} required minLength={12} /></label>
        <label>Confirm password<input autoComplete="new-password" type={visible ? 'text' : 'password'} value={confirm} onChange={e => setConfirm(e.target.value)} required minLength={12} /></label>
        <button type="button" className="pm-recovery-toggle" aria-pressed={visible} onClick={() => setVisible(v => !v)}>{visible ? 'Hide passwords' : 'Show passwords'}</button>
        <button className="pm-recovery-primary" disabled={busy}>{busy ? 'Saving...' : 'Change password'}</button>
      </form> : ['request','invalid'].includes(state.mode) && <form onSubmit={requestReset}>
        <p>Enter your registered newsroom email and we will send a secure reset link.</p>
        <label>Email address<input autoComplete="email" type="email" value={email} onChange={e => setEmail(e.target.value)} required /></label>
        <button className="pm-recovery-primary" disabled={busy || !supabase}>{busy ? 'Sending...' : 'Send reset link'}</button>
      </form>}
      <a className="pm-recovery-back" href="/admin">Back to newsroom sign in</a>
    </section>
  </main>
}
