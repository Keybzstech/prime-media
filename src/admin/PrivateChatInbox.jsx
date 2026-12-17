import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import {
  formatChatTimestamp,
  getPrivateChatError,
  isUnreadForStaff,
  normalizeChatMessage
} from '../lib/privateChat.mjs'
import './PrivateChatInbox.css'

const CONVERSATION_FIELDS = 'id,reader_id,reader_name,subject,status,last_message_at,last_message_role,last_read_at_reader,last_read_at_staff,created_at,assigned_to'
const MESSAGE_FIELDS = 'id,conversation_id,sender_id,sender_role,body,created_at'

function insertOnce(current, incoming) {
  if (!incoming?.id || current.some(message => message.id === incoming.id)) return current
  return [...current, incoming].sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
}

export default function PrivateChatInbox() {
  const [staffId, setStaffId] = useState('')
  const [conversations, setConversations] = useState([])
  const [selectedId, setSelectedId] = useState('')
  const [messages, setMessages] = useState([])
  const [filter, setFilter] = useState('open')
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [threadLoading, setThreadLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [statusBusy, setStatusBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const threadRef = useRef(null)
  const selectedIdRef = useRef('')

  const selected = useMemo(
    () => conversations.find(item => item.id === selectedId) || null,
    [conversations, selectedId]
  )
  const unreadCount = useMemo(
    () => conversations.filter(isUnreadForStaff).length,
    [conversations]
  )

  const loadConversations = useCallback(async () => {
    const { data, error: loadError } = await supabase
      .from('newsroom_chat_conversations')
      .select(CONVERSATION_FIELDS)
      .order('last_message_at', { ascending: false })
      .limit(150)
    if (loadError) throw loadError
    setConversations(data || [])
    return data || []
  }, [])

  const loadThread = useCallback(async (conversationId, markRead = true) => {
    if (!conversationId) {
      setMessages([])
      return []
    }
    const { data, error: loadError } = await supabase
      .from('newsroom_chat_messages')
      .select(MESSAGE_FIELDS)
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true })
      .limit(500)
    if (loadError) throw loadError
    setMessages(data || [])
    if (markRead) {
      const { error: readError } = await supabase.rpc('newsroom_chat_mark_read', {
        p_conversation_id: conversationId
      })
      if (readError) throw readError
      // Re-read the server timestamp rather than trusting the browser clock.
      await loadConversations()
    }
    return data || []
  }, [loadConversations])

  useEffect(() => {
    selectedIdRef.current = selectedId
  }, [selectedId])

  useEffect(() => {
    let active = true
    const initialize = async () => {
      setLoading(true)
      setError('')
      try {
        const { data: userData, error: userError } = await supabase.auth.getUser()
        if (userError || !userData?.user?.id) throw new Error('Your newsroom session has expired. Sign in again.')
        const { data: isStaff, error: staffError } = await supabase.rpc('newsroom_chat_is_staff')
        if (staffError) throw staffError
        if (!isStaff) throw new Error('Private reader messages are available to administrators and editors only.')
        if (!active) return
        setStaffId(userData.user.id)
        await loadConversations()
      } catch (loadError) {
        if (active) setError(getPrivateChatError(loadError))
      } finally {
        if (active) setLoading(false)
      }
    }
    initialize()
    return () => { active = false }
  }, [loadConversations])

  useEffect(() => {
    if (!staffId) return undefined
    const channel = supabase
      .channel('newsroom-private-chat-inbox')
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'newsroom_chat_conversations'
      }, () => {
        loadConversations().catch(loadError => setError(getPrivateChatError(loadError)))
      })
      .on('postgres_changes', {
        event: 'INSERT', schema: 'public', table: 'newsroom_chat_messages'
      }, payload => {
        const incoming = payload.new
        loadConversations().catch(loadError => setError(getPrivateChatError(loadError)))
        if (incoming?.conversation_id === selectedIdRef.current) {
          setMessages(current => insertOnce(current, incoming))
          if (incoming.sender_role === 'reader') {
            supabase.rpc('newsroom_chat_mark_read', { p_conversation_id: incoming.conversation_id })
              .then(({ error: readError }) => {
                if (readError) console.warn('Chat read receipt failed:', readError.message)
              })
          }
        }
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [staffId, loadConversations])

  useEffect(() => {
    if (!selectedId) {
      setMessages([])
      return undefined
    }
    let active = true
    setThreadLoading(true)
    setMessages([])
    loadThread(selectedId)
      .catch(loadError => active && setError(getPrivateChatError(loadError)))
      .finally(() => active && setThreadLoading(false))
    return () => { active = false }
  }, [selectedId, loadThread])

  useEffect(() => {
    if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight
  }, [messages, selectedId])

  const visibleConversations = useMemo(() => {
    const term = search.trim().toLowerCase()
    return conversations.filter(item => {
      const matchesFilter = filter === 'all' || item.status === filter
      const matchesSearch = !term || `${item.reader_name} ${item.subject}`.toLowerCase().includes(term)
      return matchesFilter && matchesSearch
    })
  }, [conversations, filter, search])

  async function sendReply(event) {
    event.preventDefault()
    if (!selected || selected.status !== 'open' || sending || !staffId) return
    const body = normalizeChatMessage(draft)
    if (!body) return
    setSending(true)
    setError('')
    try {
      const { data, error: sendError } = await supabase
        .from('newsroom_chat_messages')
        .insert({ conversation_id: selected.id, sender_id: staffId, body })
        .select(MESSAGE_FIELDS)
        .single()
      if (sendError) throw sendError
      setMessages(current => insertOnce(current, data))
      setDraft('')
      setNotice('Reply sent to the reader.')
      await loadConversations()
    } catch (sendError) {
      setError(getPrivateChatError(sendError))
    } finally {
      setSending(false)
    }
  }

  async function changeStatus(nextStatus) {
    if (!selected || statusBusy) return
    setStatusBusy(true)
    setError('')
    setNotice('')
    try {
      const { error: statusError } = await supabase.rpc('newsroom_chat_set_status', {
        p_conversation_id: selected.id,
        p_status: nextStatus
      })
      if (statusError) throw statusError
      await loadConversations()
      setNotice(nextStatus === 'closed' ? 'Conversation closed.' : 'Conversation reopened.')
    } catch (statusError) {
      setError(getPrivateChatError(statusError))
    } finally {
      setStatusBusy(false)
    }
  }

  if (loading) return <section className="admin-panel prime-chat-inbox-state" role="status">Loading private reader messages…</section>
  if (error && !staffId) {
    return (
      <section className="admin-panel prime-chat-inbox-state" role="alert">
        <strong>Private chat is not ready</strong>
        <p>{error}</p>
        <button type="button" className="admin-button admin-light" onClick={() => window.location.reload()}>Retry</button>
      </section>
    )
  }

  return (
    <section className="prime-chat-inbox" aria-label="Private reader messages">
      <header className="prime-chat-inbox-heading">
        <div>
          <p className="admin-eyebrow">READER RELATIONS</p>
          <h2>Private messages</h2>
          <p>Respond directly to readers in conversations visible only to the reader and authorised newsroom staff.</p>
        </div>
        <div className="prime-chat-inbox-total">
          <strong>{unreadCount}</strong>
          <span>Unread</span>
        </div>
      </header>

      {(error || notice) && <p className={`prime-chat-inbox-notice ${error ? 'error' : 'success'}`} role={error ? 'alert' : 'status'}>{error || notice}</p>}

      <div className="prime-chat-inbox-layout">
        <aside className="prime-chat-conversation-list" aria-label="Conversation list">
          <div className="prime-chat-list-tools">
            <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search readers or subjects" aria-label="Search conversations" />
            <div className="prime-chat-filters" role="group" aria-label="Filter conversations">
              {['open', 'closed', 'all'].map(value => (
                <button type="button" key={value} className={filter === value ? 'active' : ''} onClick={() => setFilter(value)}>{value === 'all' ? 'All' : value}</button>
              ))}
            </div>
          </div>
          <div className="prime-chat-conversation-items">
            {visibleConversations.map(item => {
              const unread = isUnreadForStaff(item)
              return (
                <button
                  type="button"
                  key={item.id}
                  className={`prime-chat-conversation-item ${selectedId === item.id ? 'selected' : ''}`}
                  onClick={() => { setSelectedId(item.id); setError(''); setNotice('') }}
                  aria-current={selectedId === item.id ? 'true' : undefined}
                >
                  <span className="prime-chat-conversation-topline">
                    <strong>{item.reader_name}</strong>
                    <time>{formatChatTimestamp(item.last_message_at)}</time>
                  </span>
                  <span className="prime-chat-conversation-subject">{item.subject}</span>
                  <span className="prime-chat-conversation-bottomline">
                    <small className={`prime-chat-list-status ${item.status}`}>{item.status}</small>
                    {unread && <span className="prime-chat-unread"><i />Unread</span>}
                  </span>
                </button>
              )
            })}
            {!visibleConversations.length && <p className="prime-chat-empty-list">No conversations match this filter.</p>}
          </div>
          <div className="prime-chat-list-footer">Showing {visibleConversations.length} of {conversations.length} conversations</div>
        </aside>

        <section className="prime-chat-thread-panel" aria-label="Selected conversation">
          {!selected ? (
            <div className="prime-chat-thread-empty">
              <span aria-hidden="true">✉</span>
              <strong>Select a reader conversation</strong>
              <p>Choose a message from the list to read and reply.</p>
            </div>
          ) : (
            <>
              <header className="prime-chat-thread-header">
                <div>
                  <h3>{selected.reader_name}</h3>
                  <p>{selected.subject} · Started {formatChatTimestamp(selected.created_at)}</p>
                </div>
                <div className="prime-chat-thread-actions">
                  <span className={`prime-chat-list-status ${selected.status}`}>{selected.status}</span>
                  {selected.status === 'open' ? (
                    <button type="button" className="admin-button admin-light" disabled={statusBusy} onClick={() => changeStatus('closed')}>{statusBusy ? 'Saving…' : 'Close conversation'}</button>
                  ) : (
                    <button type="button" className="admin-button admin-primary" disabled={statusBusy} onClick={() => changeStatus('open')}>{statusBusy ? 'Saving…' : 'Reopen conversation'}</button>
                  )}
                </div>
              </header>

              <div className="prime-chat-thread-messages" ref={threadRef} aria-live="polite">
                {threadLoading ? <p className="prime-chat-thread-loading">Loading messages…</p> : messages.map(message => (
                  <article key={message.id} className={`prime-chat-thread-message ${message.sender_role === 'staff' ? 'staff' : 'reader'}`}>
                    <div className="prime-chat-thread-bubble">
                      <span>{message.sender_role === 'staff' ? 'The newsroom' : selected.reader_name}</span>
                      <p>{message.body}</p>
                      <time dateTime={message.created_at}>{formatChatTimestamp(message.created_at)}</time>
                    </div>
                  </article>
                ))}
                {!threadLoading && !messages.length && <p className="prime-chat-thread-loading">No messages in this conversation yet.</p>}
              </div>

              {selected.status === 'open' ? (
                <form className="prime-chat-staff-reply" onSubmit={sendReply}>
                  <label className="sr-only" htmlFor="prime-chat-staff-reply">Reply to {selected.reader_name}</label>
                  <textarea id="prime-chat-staff-reply" value={draft} onChange={event => setDraft(event.target.value.slice(0, 4000))} rows={3} maxLength={4000} placeholder="Write a private reply to the reader…" required />
                  <div><small>{draft.length}/4000</small><button type="submit" className="admin-button admin-primary" disabled={sending || !normalizeChatMessage(draft)}>{sending ? 'Sending…' : 'Send reply'}</button></div>
                </form>
              ) : (
                <div className="prime-chat-thread-closed-note">This conversation is closed. Reopen it to send another reply.</div>
              )}
            </>
          )}
        </section>
      </div>
    </section>
  )
}
