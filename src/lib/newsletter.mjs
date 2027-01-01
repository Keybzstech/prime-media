export const NEWSLETTER_CONSENT_VERSION = '2026-12-27-v1'

export function normalizeNewsletterEmail(value) {
  const email = String(value || '').trim().toLowerCase()
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return ''
  return email
}

export function buildNewsletterStats(subscribers = []) {
  const rows = Array.isArray(subscribers) ? subscribers : []
  return {
    total: rows.length,
    active: rows.filter(row => row.status === 'active' && row.newsletter_consent === true).length,
    pending: rows.filter(row => row.status === 'pending').length,
    unsubscribed: rows.filter(row => row.status === 'unsubscribed').length,
    breakingAlerts: rows.filter(row => row.status === 'active' && row.breaking_alerts_consent === true).length
  }
}

export function escapeNewsletterHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char])
}

export function newsletterPlainTextToHtml(value) {
  return String(value || '')
    .trim()
    .split(/\n{2,}/)
    .filter(Boolean)
    .map(paragraph => `<p>${escapeNewsletterHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('')
}
