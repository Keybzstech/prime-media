export const PRIVATE_CHAT_MAX_LENGTH = 4000

export function isAnonymousSession(session) {
  if (session?.user?.is_anonymous === true) return true
  if (session?.user?.app_metadata?.provider === 'anonymous') return true

  const tokenPart = String(session?.access_token || '').split('.')[1]
  if (!tokenPart || typeof atob !== 'function') return false
  try {
    const base64 = tokenPart.replace(/-/g, '+').replace(/_/g, '/')
    const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0))
    const payload = JSON.parse(new TextDecoder().decode(bytes))
    return payload.is_anonymous === true
  } catch {
    return false
  }
}

export function normalizeChatMessage(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .slice(0, PRIVATE_CHAT_MAX_LENGTH)
}

export function normalizeReaderName(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
}

export function isUnreadForStaff(conversation) {
  if (!conversation || conversation.last_message_role !== 'reader') return false
  if (!conversation.last_read_at_staff) return true
  const lastMessage = new Date(conversation.last_message_at).getTime()
  const lastRead = new Date(conversation.last_read_at_staff).getTime()
  return Number.isFinite(lastMessage) && Number.isFinite(lastRead) && lastMessage > lastRead
}

export function isUnreadForReader(conversation) {
  if (!conversation || conversation.last_message_role !== 'staff') return false
  if (!conversation.last_read_at_reader) return true
  const lastMessage = new Date(conversation.last_message_at).getTime()
  const lastRead = new Date(conversation.last_read_at_reader).getTime()
  return Number.isFinite(lastMessage) && Number.isFinite(lastRead) && lastMessage > lastRead
}

export function formatChatTimestamp(value) {
  if (!value) return 'Just now'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Just now'
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
  }).format(date)
}

export function getPrivateChatError(error) {
  const message = String(error?.message || error || '')
  const code = String(error?.code || '')
  if (
    code === '42P01' || code === '42883' || code === 'PGRST202' || code === 'PGRST205' ||
    /newsroom_chat|schema cache|function .* does not exist/i.test(message)
  ) {
    return 'Private messaging has not been configured on the database yet. Apply the private-chat migration and enable anonymous sign-ins in Supabase.'
  }
  if (/anonymous.*disabled|anonymous sign.?in.*disabled/i.test(message)) {
    return 'Private chat is not enabled yet. An administrator must enable anonymous sign-ins in Supabase Authentication settings.'
  }
  if (code === '42900' || /wait before sending more messages/i.test(message)) {
    return 'You have sent several messages quickly. Please wait a moment and try again.'
  }
  if (/row-level security|permission denied|access denied/i.test(message)) {
    return 'This account does not have permission to access this conversation.'
  }
  return message || 'The private chat request could not be completed. Please try again.'
}
