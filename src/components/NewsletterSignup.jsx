import { useState } from 'react'
import { supabase } from '../supabaseClient'
import { NEWSLETTER_CONSENT_VERSION, normalizeNewsletterEmail } from '../lib/newsletter.mjs'
import './NewsletterSignup.css'

export default function NewsletterSignup() {
  const [email, setEmail] = useState('')
  const [newsletterConsent, setNewsletterConsent] = useState(false)
  const [breakingConsent, setBreakingConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [messageType, setMessageType] = useState('info')

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    const normalized = normalizeNewsletterEmail(email)
    if (!normalized) {
      setMessage('Enter a valid email address.')
      setMessageType('error')
      return
    }
    if (!newsletterConsent) {
      setMessage('Please consent to receive the newsletter before subscribing.')
      setMessageType('error')
      return
    }
    if (!supabase) {
      setMessage('Newsletter signup is temporarily unavailable. Please try again later.')
      setMessageType('error')
      return
    }
    setBusy(true)
    setMessage('')
    try {
      const { data, error } = await supabase.functions.invoke('newsletter-subscribe', {
        body: {
          action: 'subscribe',
          email: normalized,
          newsletter_consent: newsletterConsent,
          breaking_alerts_consent: breakingConsent,
          consent_version: NEWSLETTER_CONSENT_VERSION,
          source: 'public-website-footer'
        }
      })
      if (error) throw error
      if (data?.error) throw new Error(data.error)
      setMessage(data?.message || 'Check your inbox for a confirmation link.')
      setMessageType('success')
      setEmail('')
      setNewsletterConsent(false)
      setBreakingConsent(false)
    } catch {
      setMessage('We could not process your signup. Please try again.')
      setMessageType('error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="prime-newsletter-signup" aria-labelledby="prime-newsletter-title">
      <div className="prime-newsletter-copy">
        <span className="prime-newsletter-kicker">THE PRIME MEDIA BRIEFING</span>
        <h2 id="prime-newsletter-title">The news that matters, in your inbox.</h2>
        <p>Get a considered selection of important Kenyan, African and world stories. Choose whether you also want breaking-news alerts.</p>
      </div>
      <form className="prime-newsletter-form" onSubmit={submit} aria-busy={busy}>
        <label className="prime-newsletter-email-label" htmlFor="prime-newsletter-email">Email address</label>
        <div className="prime-newsletter-email-row">
          <input
            id="prime-newsletter-email"
            type="email"
            autoComplete="email"
            inputMode="email"
            maxLength={254}
            placeholder="you@example.com"
            value={email}
            onChange={event => setEmail(event.target.value)}
            disabled={busy}
            required
          />
          <button type="submit" disabled={busy || !newsletterConsent}>{busy ? 'Submitting…' : 'Subscribe'}</button>
        </div>
        <label className="prime-newsletter-consent">
          <input type="checkbox" checked={newsletterConsent} disabled={busy} onChange={event => setNewsletterConsent(event.target.checked)} required />
          <span>I agree to receive The Prime Media newsletter. I can unsubscribe at any time.</span>
        </label>
        <label className="prime-newsletter-consent">
          <input type="checkbox" checked={breakingConsent} disabled={busy} onChange={event => setBreakingConsent(event.target.checked)} />
          <span>Also send me occasional breaking-news alerts.</span>
        </label>
        {message && <p className={`prime-newsletter-message is-${messageType}`} role="status" aria-live="polite">{message}</p>}
        <small>We use your email only for the updates you select. See our <a href="/privacy/">privacy information</a>.</small>
      </form>
    </section>
  )
}
