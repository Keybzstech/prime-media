export const RECOVERY_PATH = '/admin/reset-password'
export function isRecoveryPath(path = '') { return path.replace(/\/+$/, '') === RECOVERY_PATH }
export function readRecoveryLink(location) {
  const query = new URLSearchParams(location?.search || '')
  const fragment = new URLSearchParams(String(location?.hash || '').replace(/^#/, ''))
  const type = query.get('type') || fragment.get('type')
  if (query.has('error') || fragment.has('error') || query.has('error_code') || fragment.has('error_code')) return { kind: 'invalid' }
  if (type === 'recovery' && query.get('token_hash') && !fragment.get('access_token')) return { kind: 'otp', tokenHash: query.get('token_hash') }
  if (type === 'recovery' && fragment.get('access_token') && fragment.get('refresh_token') && !query.get('token_hash')) return { kind: 'session', accessToken: fragment.get('access_token'), refreshToken: fragment.get('refresh_token') }
  if (type || query.has('token_hash') || query.has('code') || fragment.has('access_token') || fragment.has('refresh_token')) return { kind: 'invalid' }
  return { kind: 'request' }
}
export function passwordIssue(password, confirm) {
  if (password.length < 12) return 'Use at least 12 characters.'
  if (password !== confirm) return 'The passwords do not match.'
  return ''
}
export async function verifyRecovery(auth, link) {
  if (!['otp','session'].includes(link.kind)) throw new Error('A valid password reset email is required.')
  const result = link.kind === 'otp'
    ? await auth.verifyOtp({ token_hash: link.tokenHash, type: 'recovery' })
    : await auth.setSession({ access_token: link.accessToken, refresh_token: link.refreshToken })
  if (result.error || !result.data?.session?.user?.id) throw new Error('The reset link is invalid or expired.')
  const identity = await auth.getUser()
  if (identity.error || identity.data?.user?.id !== result.data.session.user.id || !identity.data.user.email || identity.data.user.is_anonymous) throw new Error('The reset account could not be verified.')
  return { id: identity.data.user.id, email: identity.data.user.email }
}
