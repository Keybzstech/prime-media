import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'

const encoder = new TextEncoder()

function allowedOrigins(): string[] {
  const defaults = [
    'https://the-prime-media.pages.dev',
    'https://the-prime-media.netlify.app',
    'https://prime-media-c8eefc.netlify.app',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:5199',
    'http://127.0.0.1:5199'
  ]
  const configured = (Deno.env.get('NEWSLETTER_ALLOWED_ORIGINS') || '')
    .split(',').map(value => value.trim().replace(/\/$/, '')).filter(Boolean)
  return [...new Set([...defaults, ...configured])]
}

function corsHeaders(origin: string): HeadersInit {
  return {
    ...(origin && allowedOrigins().includes(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-supabase-api-version, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version, x-supabase-client-version',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '300',
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Vary': 'Origin'
  }
}

function response(origin: string, status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(origin) })
}

function safePublicOrigin(value: string): string {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) return ''
    return url.origin
  } catch { return '' }
}

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char])
}

async function unsubscribeSignature(id: string): Promise<string> {
  const secret = Deno.env.get('NEWSLETTER_UNSUBSCRIBE_SECRET') || ''
  if (secret.length < 32) throw new Error('Newsletter unsubscribe signing is not configured.')
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`prime-media-newsletter:${id}`))
  return [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function paragraphs(text: string): string {
  return text.trim().split(/\n{2,}/).filter(Boolean)
    .map(part => `<p style="margin:0 0 16px;line-height:1.65">${escapeHtml(part).replace(/\n/g, '<br>')}</p>`)
    .join('')
}

Deno.serve(async request => {
  const origin = request.headers.get('Origin') || ''
  if (origin && !allowedOrigins().includes(origin)) return response(origin, 403, { error: 'This website origin is not approved for newsletter delivery.' })
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) })
  if (request.method !== 'POST') return response(origin, 405, { error: 'POST required.' })
  try {
    const root = Deno.env.get('SUPABASE_URL') || ''
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || ''
    const apiKey = Deno.env.get('RESEND_API_KEY') || ''
    const from = Deno.env.get('NEWSLETTER_FROM_EMAIL') || ''
    const publicOrigin = safePublicOrigin(Deno.env.get('NEWSLETTER_PUBLIC_ORIGIN') || '')
    if (!root || !serviceKey || !anonKey || !apiKey || !from || !publicOrigin) {
      return response(origin, 503, { error: 'Newsletter sending is not fully configured. Check Supabase and Resend Edge Function secrets.' })
    }

    const authorization = request.headers.get('Authorization') || ''
    const jwt = authorization.replace(/^Bearer\s+/i, '')
    if (!jwt) return response(origin, 401, { error: 'Administrator sign-in is required.' })

    const authClient = createClient(root, anonKey, {
      global: { headers: { Authorization: `Bearer ${jwt}` } },
      auth: { persistSession: false, autoRefreshToken: false }
    })
    const { data: userData, error: userError } = await authClient.auth.getUser()
    if (userError || !userData?.user?.id) return response(origin, 401, { error: 'Administrator sign-in is required.' })

    const db = createClient(root, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: profile, error: profileError } = await db.from('profiles')
      .select('role').eq('id', userData.user.id).maybeSingle()
    if (profileError) throw profileError
    if (profile?.role !== 'admin') return response(origin, 403, { error: 'Only an active administrator can send newsletters.' })

    const payload = await request.json()
    const campaignId = typeof payload?.campaign_id === 'string' ? payload.campaign_id : ''
    if (!campaignId) return response(origin, 400, { error: 'Campaign ID is required.' })

    const { data: campaign, error: campaignError } = await db.from('newsletter_campaigns')
      .select('id,subject,preview_text,content_text,audience,status')
      .eq('id', campaignId).maybeSingle()
    if (campaignError) throw campaignError
    if (!campaign) return response(origin, 404, { error: 'Newsletter campaign was not found.' })
    if (campaign.status !== 'draft') return response(origin, 409, { error: 'Only a draft campaign can be sent. Sent or in-progress campaigns cannot be resent.' })
    if (!String(campaign.subject || '').trim() || !String(campaign.content_text || '').trim()) {
      return response(origin, 400, { error: 'Add a subject and newsletter content before sending.' })
    }

    const consentColumn = campaign.audience === 'breaking' ? 'breaking_alerts_consent' : 'newsletter_consent'
    if (!['newsletter', 'breaking'].includes(campaign.audience)) {
      return response(origin, 400, { error: 'Campaign audience is invalid.' })
    }
    const { data: recipients, error: recipientsError, count: recipientTotal } = await db.from('newsletter_subscribers')
      .select('id,email', { count: 'exact' })
      .eq('status', 'active')
      .eq(consentColumn, true)
      .order('created_at', { ascending: true })
      .limit(1000)
    if (recipientsError) throw recipientsError
    if (!recipients?.length) return response(origin, 409, { error: 'There are no confirmed, consented subscribers to receive this newsletter.' })
    if ((recipientTotal || 0) > 1000) {
      return response(origin, 409, { error: 'This campaign has more than 1,000 eligible readers. Split the audience into smaller campaigns before sending so delivery can be monitored safely.' })
    }

    await db.from('newsletter_campaigns').update({
      status: 'sending',
      recipient_count: recipients.length,
      sent_count: 0,
      last_error: null,
      updated_at: new Date().toISOString()
    }).eq('id', campaign.id)

    let sentCount = 0
    try {
      const bodyHtml = paragraphs(campaign.content_text)
      for (let offset = 0; offset < recipients.length; offset += 100) {
        const batch = recipients.slice(offset, offset + 100)
        const messages = await Promise.all(batch.map(async subscriber => {
          const token = await unsubscribeSignature(subscriber.id)
          const unsubscribeUrl = `${publicOrigin.replace(/\/$/, '')}/newsletter/unsubscribe?id=${encodeURIComponent(subscriber.id)}&preference=${campaign.audience}&token=${encodeURIComponent(token)}`
          const html = `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#172b40"><div style="border-bottom:3px solid #c91f32;padding:16px 0"><strong style="font-size:20px">THE PRIME MEDIA</strong></div>${campaign.preview_text ? `<p style="color:#667789">${escapeHtml(campaign.preview_text)}</p>` : ''}<main style="padding:18px 0">${bodyHtml}</main><footer style="border-top:1px solid #e2e8f0;padding-top:14px;color:#7b8793;font-size:12px"><p>You are receiving this because you opted in to THE PRIME MEDIA email updates.</p><p><a href="${unsubscribeUrl}">Unsubscribe from email updates</a> · <a href="${publicOrigin.replace(/\/$/, '')}/privacy/">Privacy information</a></p></footer></div>`
          return { from, to: [subscriber.email], subject: campaign.subject, html, text: `${campaign.preview_text || ''}\n\n${campaign.content_text}\n\nUnsubscribe: ${unsubscribeUrl}` }
        }))
        const providerResponse = await fetch('https://api.resend.com/emails/batch', {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(messages)
        })
        if (!providerResponse.ok) {
          const detail = (await providerResponse.text()).slice(0, 600)
          throw new Error(`Email provider rejected a batch (${providerResponse.status}): ${detail}`)
        }
        sentCount += batch.length
        await db.from('newsletter_campaigns').update({
          sent_count: sentCount,
          updated_at: new Date().toISOString()
        }).eq('id', campaign.id)
      }
      const { error: completeError } = await db.from('newsletter_campaigns').update({
        status: 'sent',
        sent_count: sentCount,
        recipient_count: recipients.length,
        sent_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      }).eq('id', campaign.id)
      if (completeError) throw completeError
      return response(origin, 200, { ok: true, sent_count: sentCount, recipient_count: recipients.length })
    } catch (error) {
      await db.from('newsletter_campaigns').update({
        status: 'failed',
        sent_count: sentCount,
        last_error: String(error?.message || error).slice(0, 1000),
        updated_at: new Date().toISOString()
      }).eq('id', campaign.id)
      throw error
    }
  } catch (error) {
    console.error('[newsletter-send]', error)
    return response(origin, 500, { error: String(error?.message || 'Newsletter delivery failed.').slice(0, 1000) })
  }
})
