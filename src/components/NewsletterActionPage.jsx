import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import './NewsletterSignup.css'

export default function NewsletterActionPage({ action = 'confirm' }) {
  const [status, setStatus] = useState('working')
  const [message, setMessage] = useState(action === 'unsubscribe' ? 'Updating your email preferences…' : 'Confirming your subscription…')

  useEffect(() => {
    let active = true
    async function run() {
      const params = new URLSearchParams(window.location.search)
      const token = params.get('token') || ''
      const id = params.get('id') || ''
      if (!token || (action === 'unsubscribe' && !id)) {
        if (active) {
          setStatus('error')
          setMessage('This link is incomplete or invalid. Please contact the newsroom for help.')
        }
        return
      }
      if (!supabase) {
        if (active) {
          setStatus('error')
          setMessage('The newsletter service is temporarily unavailable. Please try again later.')
        }
        return
      }
      try {
        const { data, error } = await supabase.functions.invoke('newsletter-subscribe', {
          body: { action, token, id, preference: params.get('preference') || 'all' }
        })
        if (error) throw error
        if (data?.error) throw new Error(data.error)
        if (active) {
          setStatus('success')
          setMessage(data?.message || (action === 'unsubscribe' ? 'You have been unsubscribed.' : 'Your subscription is confirmed. Thank you for joining us.'))
          window.history.replaceState({}, '', window.location.pathname)
        }
      } catch (error) {
        if (active) {
          setStatus('error')
          setMessage(error?.message || 'We could not update your subscription. Please try again.')
        }
      }
    }
    run()
    return () => { active = false }
  }, [action])

  return (
    <main className="prime-newsletter-action-page">
      <a href="/" className="prime-newsletter-action-brand">THE PRIME MEDIA</a>
      <section className="prime-newsletter-action-card" aria-live="polite">
        <span className={`prime-newsletter-action-mark is-${status}`} aria-hidden="true">{status === 'success' ? '✓' : status === 'error' ? '!' : '…'}</span>
        <h1>{action === 'unsubscribe' ? 'Email preferences' : 'Newsletter confirmation'}</h1>
        <p>{message}</p>
        <a href="/" className="prime-newsletter-home-link">Return to The Prime Media</a>
      </section>
    </main>
  )
}
