import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import {
  formatChatTimestamp,
  getPrivateChatError,
  normalizeChatMessage,
  normalizeReaderName,
  isUnreadForReader
} from '../lib/privateChat.mjs'
import './PrivateReaderChat.css'

const CONVERSATION_FIELDS = 'id,reader_id,reader_name,subject,status,last_message_at,last_message_role,last_read_at_reader,last_read_at_staff,created_at'
const MESSAGE_FIELDS = 'id,conversation_id,sender_id,sender_role,body,created_at'

function addMessageOnce(current, incoming) {
  if (!incoming?.id || current.some(message => message.id === incoming.id)) return current
  return [...current, incoming].sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
}

export default function PrivateReaderChat() {
  const [open, setOpen] = useState(false)
  const [session, setSession] = useState(null)
  const [identityLoading, setIdentityLoading] = useState(true)
  const [staffAccount, setStaffAccount] = useState(false)
  const [conversation, setConversation] = useState(null)
  const [messages, setMessages] = useState([])
  const [readerName, setReaderName] = useState('')
  const [subject, setSubject] = useState('')
  const [draft, setDraft] = useState('')
  const [loadingConversation, setLoadingConversation] = useState(false)
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState('')
  const [noticeType, setNoticeType] = useState('info')
  const messageListRef = useRef(null)

  const notify = useCallback((message, type = 'info') => {
    setNotice(message)
    setNoticeType(type)
  }, [])

  const loadLatestConversation = useCallback(async (userId) => {
    if (!userId) return null
    const { data, error } = await supabase
      .from('newsroom_chat_conversations')
      .select(CONVERSATION_FIELDS)
      .eq('reader_id', userId)
      .order('last_message_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) throw error
    setConversation(data || null)
    return data || null
  }, [])

  const loadMessages = useCallback(async (conversationId) => {
    if (!conversationId) {
      setMessages([])
      return []
    }
    const { data, error } = await supabase
      .from('newsroom_chat_messages')
      .select(MESSAGE_FIELDS)
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true })
      .limit(300)
    if (error) throw error
    setMessages(data || [])
    return data || []
  }, [])

  useEffect(() => {
    let active = true

    // Public previews may intentionally omit Supabase credentials. Keep the
    // optional chat widget from crashing the entire public newsroom in that case.
    if (!supabase) {
      setIdentityLoading(false)
      notify('Private chat is unavailable in this preview because the newsroom connection is not configured.', 'info')
      return () => { active = false }
    }

    const initialize = async () => {
      try {
        const { data, error } = await supabase.auth.getSession()
        if (error) throw error
        if (active) setSession(data?.session || null)
      } catch (error) {
        if (active) notify(getPrivateChatError(error), 'error')
      } finally {
        if (active) setIdentityLoading(false)
      }
    }
    initialize()
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      if (!nextSession) {
        setConversation(null)
        setMessages([])
        setStaffAccount(false)
      }
    })
    return () => {
      active = false
      data?.subscription?.unsubscribe()
    }
  }, [notify])

  useEffect(() => {
    if (!session?.user?.id) {
      setConversation(null)
      setMessages([])
      setStaffAccount(false)
      return undefined
    }

    let active = true
    setLoadingConversation(true)
    const load = async () => {
      try {
        const { data: staff, error: staffError } = await supabase.rpc('newsroom_chat_is_staff')
        if (staffError) throw staffError
        if (!active) return
        setStaffAccount(Boolean(staff))
        if (staff) {
          setConversation(null)
          setMessages([])
          return
        }
        const latest = await loadLatestConversation(session.user.id)
        if (active && latest) await loadMessages(latest.id)
      } catch (error) {
        if (active) notify(getPrivateChatError(error), 'error')
      } finally {
        if (active) setLoadingConversation(false)
      }
    }
    load()
    return () => { active = false }
  }, [session?.user?.id, loadLatestConversation, loadMessages, notify])

  useEffect(() => {
    if (!open || !conversation?.id || !session?.user?.id || staffAccount) return undefined
    let active = true
    supabase.rpc('newsroom_chat_mark_read', { p_conversation_id: conversation.id })
      .then(({ error }) => {
        if (active && error) notify(getPrivateChatError(error), 'error')
      })
    return () => { active = false }
  }, [open, conversation?.id, session?.user?.id, staffAccount, notify])

  useEffect(() => {
    if (!conversation?.id || !session?.user?.id || staffAccount) return undefined

    const channel = supabase
      .channel(`reader-private-chat-${conversation.id}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'newsroom_chat_messages',
        filter: `conversation_id=eq.${conversation.id}`
      }, payload => {
        const incoming = payload.new
        setMessages(current => addMessageOnce(current, incoming))
        if (incoming?.sender_role === 'staff' && open) {
          supabase.rpc('newsroom_chat_mark_read', { p_conversation_id: conversation.id })
            .then(({ error }) => { if (error) console.warn('Could not update chat read receipt:', error.message) })
        }
      })
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'newsroom_chat_conversations',
        filter: `id=eq.${conversation.id}`
      }, payload => {
        setConversation(current => current?.id === payload.new.id ? payload.new : current)
      })
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [conversation?.id, session?.user?.id, staffAccount, open])

  useEffect(() => {
    if (!open || !messageListRef.current) return
    messageListRef.current.scrollTop = messageListRef.current.scrollHeight
  }, [messages, open])

  async function ensureReaderSession() {
    if (!supabase) {
      throw new Error('Private chat is unavailable because the newsroom connection is not configured.')
    }
    if (session?.user?.id) return session
    const { data, error } = await supabase.auth.signInAnonymously({
      options: { data: { account_purpose: 'private_newsroom_chat' } }
    })
    if (error) throw error
    if (!data?.session?.user?.id) throw new Error('The private chat session could not be created.')
    setSession(data.session)
    return data.session
  }

  async function createConversation(userId, name, initialSubject) {
    const payload = {
      reader_id: userId,
      reader_name: name,
      subject: initialSubject || 'Message to the newsroom'
    }
    const { data, error } = await supabase
      .from('newsroom_chat_conversations')
      .insert(payload)
      .select(CONVERSATION_FIELDS)
      .single()
    if (!error) return data

    // A second tab may have created the one permitted open conversation first.
    if (error.code === '23505') {
      const existing = await loadLatestConversation(userId)
      if (existing?.status === 'open') return existing
    }
    throw error
  }

  async function insertMessage(targetConversation, userId, body) {
    const { data, error } = await supabase
      .from('newsroom_chat_messages')
      .insert({
        conversation_id: targetConversation.id,
        sender_id: userId,
        body
      })
      .select(MESSAGE_FIELDS)
      .single()
    if (error) throw error
    setMessages(current => addMessageOnce(current, data))
    return data
  }

  async function handleInitialMessage(event) {
    event.preventDefault()
    if (sending) return
    const name = normalizeReaderName(readerName)
    const body = normalizeChatMessage(draft)
    if (name.length < 2) return notify('Enter your name so the newsroom knows who is contacting them.', 'error')
    if (!body) return notify('Write a message before starting the conversation.', 'error')

    setSending(true)
    notify('Opening your private conversation…')
    try {
      const activeSession = await ensureReaderSession()
      const { data: staff, error: staffError } = await supabase.rpc('newsroom_chat_is_staff')
      if (staffError) throw staffError
      if (staff) {
        setStaffAccount(true)
        throw new Error('You are signed in with a newsroom staff account. Use the administrator workspace to manage reader messages.')
      }

      let target = conversation
      if (!target || target.status !== 'open') {
        target = await createConversation(activeSession.user.id, name, subject.trim())
      }
      setConversation(target)
      setReaderName(name)
      await insertMessage(target, activeSession.user.id, body)
      setDraft('')
      setSubject('')
      notify('Your private message has been sent to the newsroom.', 'success')
    } catch (error) {
      notify(getPrivateChatError(error), 'error')
    } finally {
      setSending(false)
    }
  }

  async function handleReply(event) {
    event.preventDefault()
    if (sending || !conversation || conversation.status !== 'open') return
    const body = normalizeChatMessage(draft)
    if (!body) return
    setSending(true)
    setNotice('')
    try {
      const activeSession = await ensureReaderSession()
      await insertMessage(conversation, activeSession.user.id, body)
      setDraft('')
    } catch (error) {
      notify(getPrivateChatError(error), 'error')
    } finally {
      setSending(false)
    }
  }

  async function startAnotherConversation() {
    setConversation(null)
    setMessages([])
    setDraft('')
    setSubject('')
    setNotice('Start a new private conversation with the newsroom.')
    setNoticeType('info')
  }

  const hasOpenConversation = conversation?.status === 'open'

  if (!supabase) return null

  return (
    <div className="prime-private-chat-root">
      {open && (
        <section id="prime-private-chat-panel" className="prime-private-chat-panel" role="dialog" aria-modal="false" aria-labelledby="prime-private-chat-title">
          <header className="prime-private-chat-header">
            <div>
              <span className="prime-private-chat-eyebrow">PRIVATE NEWSROOM SUPPORT</span>
              <h2 id="prime-private-chat-title">Message The Prime Media</h2>
              <p>Talk directly with our newsroom team.</p>
            </div>
            <button type="button" className="prime-private-chat-close" onClick={() => setOpen(false)} aria-label="Close private chat">×</button>
          </header>

          <div className="prime-private-chat-privacy">
            <span aria-hidden="true">🔒</span>
            <span>Your conversation is private. Only you and authorised newsroom staff can read it.</span>
          </div>

          {notice && <p className={`prime-private-chat-notice ${noticeType}`} role={noticeType === 'error' ? 'alert' : 'status'}>{notice}</p>}

          {identityLoading || loadingConversation ? (
            <div className="prime-private-chat-state" role="status">Checking your private messages…</div>
          ) : staffAccount ? (
            <div className="prime-private-chat-state">
              <strong>You are signed in as newsroom staff.</strong>
              <p>Open the newsroom dashboard to read and reply to private reader messages.</p>
              <a href="/admin">Open newsroom dashboard</a>
            </div>
          ) : conversation ? (
            <>
              <div className="prime-private-chat-thread-heading">
                <div>
                  <strong>{conversation.subject}</strong>
                  <small>{conversation.status === 'open' ? 'Conversation open' : 'Conversation closed'}</small>
                </div>
                <span className={`prime-private-chat-status ${conversation.status}`}>{conversation.status}</span>
              </div>
              <div className="prime-private-chat-messages" ref={messageListRef} aria-label="Private conversation messages" aria-live="polite">
                {messages.map(message => (
                  <article key={message.id} className={`prime-private-chat-message ${message.sender_role === 'reader' ? 'from-reader' : 'from-staff'}`}>
                    <div className="prime-private-chat-bubble">
                      <span className="prime-private-chat-sender">{message.sender_role === 'reader' ? 'You' : 'The newsroom'}</span>
                      <p>{message.body}</p>
                      <time dateTime={message.created_at}>{formatChatTimestamp(message.created_at)}</time>
                    </div>
                  </article>
                ))}
                {!messages.length && <p className="prime-private-chat-state">No messages yet.</p>}
              </div>
              {hasOpenConversation ? (
                <form className="prime-private-chat-reply" onSubmit={handleReply}>
                  <label className="sr-only" htmlFor="prime-private-chat-reply-input">Write a reply</label>
                  <textarea
                    id="prime-private-chat-reply-input"
                    value={draft}
                    onChange={event => setDraft(event.target.value.slice(0, 4000))}
                    placeholder="Write your message…"
                    rows={3}
                    maxLength={4000}
                    required
                  />
                  <div className="prime-private-chat-compose-footer">
                    <small>{draft.length}/4000</small>
                    <button type="submit" disabled={sending || !normalizeChatMessage(draft)}>{sending ? 'Sending…' : 'Send message'}</button>
                  </div>
                </form>
              ) : (
                <div className="prime-private-chat-closed">
                  <p>This conversation has been closed by the newsroom.</p>
                  <button type="button" onClick={startAnotherConversation}>Start a new conversation</button>
                </div>
              )}
            </>
          ) : (
            <form className="prime-private-chat-start" onSubmit={handleInitialMessage}>
              <p className="prime-private-chat-intro">Send a private message to our newsroom. A team member will respond in this chat.</p>
              <label htmlFor="prime-private-chat-name">Your name</label>
              <input
                id="prime-private-chat-name"
                type="text"
                value={readerName}
                onChange={event => setReaderName(event.target.value.slice(0, 80))}
                placeholder="Enter your name"
                maxLength={80}
                autoComplete="name"
                required
              />
              <label htmlFor="prime-private-chat-subject">Subject <span>(optional)</span></label>
              <input
                id="prime-private-chat-subject"
                type="text"
                value={subject}
                onChange={event => setSubject(event.target.value.slice(0, 140))}
                placeholder="What is your message about?"
                maxLength={140}
              />
              <label htmlFor="prime-private-chat-first-message">Your message</label>
              <textarea
                id="prime-private-chat-first-message"
                value={draft}
                onChange={event => setDraft(event.target.value.slice(0, 4000))}
                placeholder="How can our newsroom help?"
                rows={4}
                maxLength={4000}
                required
              />
              <div className="prime-private-chat-compose-footer">
                <small>{draft.length}/4000</small>
                <button type="submit" disabled={sending || !normalizeReaderName(readerName) || !normalizeChatMessage(draft)}>{sending ? 'Opening chat…' : 'Start private chat'}</button>
              </div>
              <p className="prime-private-chat-session-note">Your private chat is saved to this browser. If you clear browser data or use another device, this anonymous chat session cannot be recovered.</p>
            </form>
          )}
        </section>
      )}

      <button
        type="button"
        className={`prime-private-chat-launcher ${open ? 'is-open' : ''}`}
        aria-expanded={open}
        aria-controls="prime-private-chat-panel"
        onClick={() => setOpen(value => !value)}
      >
        <span aria-hidden="true">{open ? '×' : '✉'}</span>
        <span>{open ? 'Close chat' : 'Private chat'}</span>
        {!open && isUnreadForReader(conversation) && <i className="prime-private-chat-unread-dot" aria-label="New newsroom reply" />}
      </button>
    </div>
  )
}
