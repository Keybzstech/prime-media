import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'

const BRIDGE_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/prime-media-local-ai-bridge`
const DEFAULT_MODEL = 'qwen2.5:3b'

function createWorkerToken() {
  const bytes = new Uint8Array(48)
  crypto.getRandomValues(bytes)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function downloadCredential(credential) {
  const blob = new Blob([JSON.stringify(credential, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'prime-media-worker-credential.json'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

export default function LocalAIWorkerManager() {
  const [workerName, setWorkerName] = useState('')
  const [workers, setWorkers] = useState([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('Sign in as an Admin or Subadmin to register and manage laptops.')

  const adminRequest = useCallback(async (body) => {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession()
    if (sessionError) throw sessionError
    const token = sessionData?.session?.access_token
    if (!token) throw new Error('Your Prime Media login session has expired. Sign in again.')
    const { data, error } = await supabase.functions.invoke('prime-media-local-ai-bridge', {
      body,
      headers: { Authorization: `Bearer ${token}` },
    })
    if (error) throw error
    if (!data?.success) throw new Error(data?.error || 'The local AI bridge rejected the request.')
    return data
  }, [])

  const refreshWorkers = useCallback(async () => {
    setBusy(true)
    try {
      const data = await adminRequest({ action: 'list_workers' })
      setWorkers(Array.isArray(data.workers) ? data.workers : [])
      setMessage(`Loaded ${Array.isArray(data.workers) ? data.workers.length : 0} registered laptop(s).`)
    } catch (error) {
      setMessage(error?.message || 'Could not load registered laptops.')
    } finally {
      setBusy(false)
    }
  }, [adminRequest])

  useEffect(() => { refreshWorkers() }, [refreshWorkers])

  async function registerWorker() {
    const name = workerName.trim()
    if (name.length < 2 || name.length > 120) {
      setMessage('Enter a laptop name between 2 and 120 characters.')
      return
    }
    setBusy(true)
    try {
      const workerToken = createWorkerToken()
      const data = await adminRequest({ action: 'register', worker_name: name, worker_token: workerToken })
      if (!data.worker_id) throw new Error('The bridge did not return a worker ID.')
      downloadCredential({
        worker_id: data.worker_id,
        worker_token: workerToken,
        bridge_url: BRIDGE_URL,
        ollama_url: 'http://127.0.0.1:11434',
        model: DEFAULT_MODEL,
        poll_ms: 4000,
      })
      setWorkerName('')
      setMessage(`Laptop ${name} registered. Import the downloaded credential on that laptop. Keep the file private; it contains that device's one-time credential.`)
      await refreshWorkers()
    } catch (error) {
      setMessage(error?.message || 'Laptop registration failed.')
    } finally {
      setBusy(false)
    }
  }

  async function revokeWorker(worker) {
    if (!window.confirm(`Revoke ${worker.worker_name}? This laptop will no longer be able to claim jobs.`)) return
    setBusy(true)
    try {
      await adminRequest({ action: 'revoke_worker', worker_id: worker.worker_id })
      setMessage(`${worker.worker_name} has been revoked.`)
      await refreshWorkers()
    } catch (error) {
      setMessage(error?.message || 'Could not revoke this laptop.')
    } finally {
      setBusy(false)
    }
  }

  return <section aria-label="Distributed local AI laptops" style={{ display: 'grid', gap: 10, padding: 14, border: '1px solid #bfdbfe', borderRadius: 10, background: '#f8fbff' }}>
    <strong>Distributed Ollama laptops</strong>
    <p style={{ margin: 0, fontSize: 13 }}>Your existing Prime Media Admin/Subadmin login authorises registration. No second password is requested. Each laptop receives its own revocable credential.</p>
    <label style={{ display: 'grid', gap: 5, fontSize: 13 }}>
      Laptop name
      <input value={workerName} onChange={event => setWorkerName(event.target.value)} maxLength={120} placeholder="e.g. Lenovo-Office or Laptop-2" style={{ padding: 9, border: '1px solid #cbd5e1', borderRadius: 6 }} />
    </label>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      <button type="button" className="admin-button admin-primary" disabled={busy} onClick={registerWorker}>{busy ? 'Please wait…' : 'Register this laptop & download credential'}</button>
      <button type="button" className="admin-button admin-light" disabled={busy} onClick={refreshWorkers}>Refresh laptops</button>
    </div>
    <p role="status" aria-live="polite" style={{ margin: 0, fontSize: 13 }}>{message}</p>
    {workers.length > 0 && <div style={{ display: 'grid', gap: 7 }}>
      <strong style={{ fontSize: 13 }}>Registered devices</strong>
      {workers.map(worker => <div key={worker.worker_id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: 9, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 7 }}>
        <div style={{ minWidth: 0, display: 'grid', gap: 3 }}>
          <strong style={{ fontSize: 13 }}>{worker.worker_name}</strong>
          <small style={{ color: '#64748b' }}>{worker.active ? 'Active' : 'Revoked'} · Last seen: {worker.last_seen_at ? new Date(worker.last_seen_at).toLocaleString() : 'Not yet connected'}</small>
        </div>
        {worker.active && <button type="button" className="admin-button admin-light" disabled={busy} onClick={() => revokeWorker(worker)}>Revoke</button>}
      </div>)}
    </div>}
    <small style={{ color: '#64748b' }}>The downloaded JSON contains a device secret. Import it on the intended laptop only, then delete the downloaded copy. Do not email or share it.</small>
  </section>
}
