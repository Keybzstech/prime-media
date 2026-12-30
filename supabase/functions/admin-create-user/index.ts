// Prime Media — authenticated staff invitation endpoint.
// New accounts receive an Auth invite. Existing accounts receive a magic link.
// Existing profiles and permission overrides remain unchanged until acceptance.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'

const url = Deno.env.get('SUPABASE_URL') || ''
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || ''

const LOCAL_ORIGINS = [
  'https://the-prime-media.pages.dev',
  'https://the-prime-media.netlify.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5199',
  'http://127.0.0.1:5199',
]

function allowedOrigins(): Set<string> {
  const configured = (Deno.env.get('NEWSROOM_ADMIN_ORIGIN') || '')
    .split(',')
    .map(value => value.trim().replace(/\/$/, ''))
    .filter(Boolean)
  return new Set([...LOCAL_ORIGINS, ...configured])
}

function reply(origin: string, status: number, body: Record<string, unknown>): Response {
  const allowed = allowedOrigins()
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...(origin && allowed.has(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version, x-supabase-client-version',
      'Access-Control-Max-Age': '300',
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      Vary: 'Origin',
    },
  })
}

async function findExistingAccount(admin: any, email: string, administratorId: string) {
  const { data, error } = await admin.rpc('prime_media_find_staff_invitation_account', {
    p_admin_id: administratorId, p_email: email,
  })
  if (error) throw new Error('Could not verify the authoritative authentication email.')
  return data as { id: string; role: string | null; is_anonymous: boolean; auth_banned: boolean; reinvite_eligible: boolean; initial_invitation_incomplete: boolean } | null
}

Deno.serve(async (req: Request) => {
  const origin = (req.headers.get('origin') || '').replace(/\/$/, '')
  if (origin && !allowedOrigins().has(origin)) {
    return reply(origin, 403, { ok: false, error: 'Origin not allowed' })
  }

  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        ...(origin && allowedOrigins().has(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version, x-supabase-client-version',
        'Access-Control-Max-Age': '300',
        Vary: 'Origin',
      },
    })
  }

  if (req.method !== 'POST') return reply(origin, 405, { ok: false, error: 'POST required' })
  if (!url || !serviceKey) {
    return reply(origin, 503, { ok: false, error: 'Staff invitation service is not configured' })
  }

  const token = (req.headers.get('authorization') || '').match(/^Bearer\s+(.+)$/i)?.[1]
  if (!token) return reply(origin, 401, { ok: false, error: 'Administrator sign-in required' })

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  try {
    const { data: authData, error: authError } = await admin.auth.getUser(token)
    const administrator = authData?.user
    if (authError || !administrator || administrator.is_anonymous === true ||
        administrator.app_metadata?.provider === 'anonymous') {
      return reply(origin, 401, { ok: false, error: 'Invalid or expired administrator session' })
    }

    const { data: adminProfile, error: adminProfileError } = await admin
      .from('profiles')
      .select('role')
      .eq('id', administrator.id)
      .maybeSingle()

    if (adminProfileError || adminProfile?.role !== 'admin') {
      return reply(origin, 403, { ok: false, error: 'Administrator access required' })
    }

    const { error: actorError } = await admin.rpc('prime_media_assert_staff_admin', { p_admin_id: administrator.id })
    if (actorError) return reply(origin, 403, { ok: false, error: 'Active administrator access required' })

    let body: Record<string, unknown>
    try {
      const parsed = await req.json()
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid body')
      body = parsed
    } catch {
      return reply(origin, 400, { ok: false, error: 'A valid JSON request is required' })
    }

    if (body.action !== 'invite_staff') {
      return reply(origin, 400, { ok: false, error: 'Unsupported staff invitation action' })
    }

    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    const role = typeof body.role === 'string' ? body.role : ''
    const displayName = typeof body.display_name === 'string' ? body.display_name.trim() : ''
    if (displayName.length > 100 || /[\u0000-\u001f\u007f]/.test(displayName)) {
      return reply(origin, 400, { ok: false, error: 'Staff display name must not exceed 100 characters' })
    }
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return reply(origin, 400, { ok: false, error: 'Enter a valid staff email address' })
    }
    if (!['writer', 'editor', 'subadmin'].includes(String(role))) {
      return reply(origin, 400, { ok: false, error: 'Select Writer, Editor or Subadmin' })
    }

    const redirectOrigin = origin || (Deno.env.get('NEWSROOM_ADMIN_ORIGIN') || '').split(',')[0]?.trim().replace(/\/$/, '') || ''
    const redirectTo = `${redirectOrigin}/staff/accept`
    if (!redirectOrigin || (!redirectOrigin.startsWith('https://') &&
        !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(redirectOrigin))) {
      return reply(origin, 503, { ok: false, error: 'Configure NEWSROOM_ADMIN_ORIGIN to the deployed website origin' })
    }

    const { error: expiryError } = await admin.rpc('admin_expire_staff_invitations')
    if (expiryError) {
      return reply(origin, 500, { ok: false, error: 'Could not refresh pending invitation status.' })
    }
    const { data: pendingInvitations, error: pendingError } = await admin.rpc('admin_list_staff_invitations', {
      p_admin_id: administrator.id,
    })
    if (pendingError || !Array.isArray(pendingInvitations)) {
      return reply(origin, 500, { ok: false, error: 'Could not check for an existing pending invitation.' })
    }
    if (pendingInvitations.some((item: Record<string, unknown>) =>
      String(item.email || '').trim().toLowerCase() === email && item.status === 'pending'
    )) {
      return reply(origin, 409, { ok: false, error: 'A pending invitation already exists for this email.' })
    }

    const existing = await findExistingAccount(admin, email, administrator.id)
    if (existing?.role === 'admin') {
      return reply(origin, 409, { ok: false, error: 'This email already belongs to an Administrator account.' })
    }

    if (existing?.is_anonymous || (existing?.auth_banned && !existing?.reinvite_eligible) ||
        (existing?.initial_invitation_incomplete && !existing?.reinvite_eligible)) {
      return reply(origin, 409, { ok: false, error: 'This authentication account is restricted or has an incomplete invitation. Review its status; ordinary invitations cannot bypass a staff restriction.' })
    }

    if (existing) {
      if (!anonKey) return reply(origin, 503, { ok: false, error: 'Invitation email delivery is not configured.' })
      const reissuing = existing.reinvite_eligible === true
      const { data: invitation, error: recordError } = reissuing
        ? await admin.rpc('prime_media_prepare_staff_reinvitation', {
            p_admin_id: administrator.id, p_user_id: existing.id, p_email: email, p_role: role,
          })
        : await admin.rpc('admin_record_staff_invitation_v2', {
            p_user_id: existing.id, p_email: email, p_role: role,
            p_invited_by: administrator.id, p_account_was_existing: true,
          })

      if (recordError || invitation?.ok !== true) {
        const duplicate = recordError?.code === '23505' || /pending staff invitation/i.test(recordError?.message || '')
        return reply(origin, duplicate ? 409 : 500, {
          ok: false, error: duplicate ? 'A pending invitation already exists for this email.' : 'Could not record the staff invitation.',
        })
      }

      // Cleanup is confirmed before claiming the invitation is inactive.
      async function cancelInvitation(reason: string) {
        const { data: cancelled, error: cancellationError } = await admin.rpc('admin_revoke_staff_invitation_v2', {
          p_invitation_id: invitation.invitation_id, p_admin_id: administrator.id, p_reason: reason,
        })
        const isCancelled = !cancellationError && cancelled?.ok === true && ['revoked','expired'].includes(cancelled.status)
        let restored = true
        if (isCancelled && reissuing && existing.auth_banned) {
          const { error: restoreError } = await admin.auth.admin.updateUserById(existing.id, { ban_duration: '876000h' })
          restored = !restoreError
        }
        return isCancelled && restored
      }

      // Reissue only a transactionally held initial invitation; never unban an ordinary staff account.
      if (reissuing && existing.auth_banned) {
        const { error: unbanError } = await admin.auth.admin.updateUserById(existing.id, { ban_duration: 'none' })
        if (unbanError) {
          const cancelled = await cancelInvitation('Could not restore invitation-only email access')
          return reply(origin, 502, { ok: false, partial_failure: !cancelled, error: cancelled ? 'Could not restore invitation-only email access; invitation cancelled.' : 'Invitation setup requires administrator reconciliation.' })
        }
      }
      const mailClient = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } })
      const { error: mailError } = await mailClient.auth.signInWithOtp({
        email, options: { emailRedirectTo: redirectTo, shouldCreateUser: false },
      })
      if (mailError) {
        const cancelled = await cancelInvitation('Invitation email delivery failed')
        console.error('Existing-account invitation email failed', mailError.message)
        return reply(origin, 502, { ok: false, partial_failure: !cancelled,
          error: cancelled ? 'The sign-in email could not be sent. Invitation cancelled.' : 'Email delivery failed and cancellation requires administrator reconciliation.' })
      }
      return reply(origin, 200, {
        ok: true, invited: true, account_type: reissuing ? 'new' : 'existing', reissued: reissuing,
        email_sent: true, user_id: existing.id, role,
        invitation_id: invitation.invitation_id, expires_at: invitation.expires_at,
        message: reissuing ? 'A fresh invitation was sent. Newsroom access remains paused until acceptance.' : 'A secure sign-in link was sent. The existing account role and permissions remain unchanged until the recipient accepts.',
      })
    }

    const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
      redirectTo,
      ...(displayName ? { data: { full_name: displayName } } : {}),
    })

    if (inviteError || !invited.user) {
      return reply(origin, inviteError?.status === 422 ? 409 : 400, {
        ok: false,
        error: inviteError?.status === 422
          ? 'An account with this email already exists. Refresh staff records and retry the existing-account invitation.'
          : inviteError?.message || 'Supabase could not send the invitation.',
      })
    }

    const { data: invitation, error: recordError } = await admin.rpc('admin_record_staff_invitation_v2', {
      p_user_id: invited.user.id,
      p_email: email,
      p_role: role,
      p_invited_by: administrator.id,
      p_account_was_existing: false,
    })

    if (recordError || invitation?.ok !== true) {
      const { error: cleanupError } = await admin.auth.admin.deleteUser(invited.user.id)
      console.error('New staff invitation record failed', recordError?.message, cleanupError?.message)
      const duplicate = recordError?.code === '23505' || /pending staff invitation/i.test(recordError?.message || '')
      return reply(origin, duplicate ? 409 : 500, {
        ok: false,
        error: cleanupError
          ? 'Invitation setup failed and incomplete account cleanup requires administrator review.'
          : duplicate
            ? 'A pending invitation already exists for this email.'
            : 'Invitation setup failed; the incomplete authentication account was removed.',
      })
    }

    return reply(origin, 200, {
      ok: true,
      invited: true,
      account_type: 'new',
      email_sent: true,
      user_id: invited.user.id,
      role,
      invitation_id: invitation.invitation_id,
      expires_at: invitation.expires_at,
      message: 'Staff invitation sent. The recipient must use the email link to set a password and accept the invitation.',
    })
  } catch (error) {
    console.error('Staff invitation request failed', error instanceof Error ? error.message : 'unknown error')
    return reply(origin, 500, { ok: false, error: 'The staff invitation could not be completed.' })
  }
})
