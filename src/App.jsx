import { lazy, Suspense, useEffect, useMemo, useCallback, useState } from 'react'
import { supabase } from './supabaseClient'
import { useLiveArticles, fetchArticleBody } from './data/articles'
import TrackedAdvertisement from './components/TrackedAdvertisement.jsx'
import ArticlePhoto from './components/ArticlePhoto.jsx'
import DOMPurify from 'dompurify'
import { sanitizePublicArticleBody, summaryRepeatsBody } from './lib/publicArticleContent.mjs'
import { articlePath, findArticleForRoute } from './lib/publicRoutes.mjs'
import { selectRelatedArticles } from './lib/relatedArticles.mjs'
import { buildPublicSeo, safeJsonLd } from './lib/publicSeo.mjs'
import { formatPublishedDate } from './lib/articlePresentation.mjs'
import { readSavedIds, toggleSavedId, READING_LIST_EVENT, isOrdinaryArticleClick } from './lib/readingList.mjs'
import './App.css'
import './styles/primeMedia2026.css'
import './styles/primeMediaLaunch.css'
import DailyEdition from './components/DailyEdition.jsx'
import { statisticsAllowed, setStatisticsPreference, readershipIdentity } from './lib/readerStatistics.mjs'
import { NEWS_SECTIONS, sectionPath, editionPath, readPublicRoute, filterPublicStories, availableEditions } from './lib/publicDiscovery.mjs'

const AdminDashboard = lazy(() => import('./admin/AdminDashboard.jsx'))
const StaffAcceptInvitation = lazy(() => import('./staff/StaffAcceptInvitation.jsx'))
const PrivateReaderChat = lazy(() => import('./components/PrivateReaderChat.jsx'))
const PublicInfoPage = lazy(() => import('./components/PublicInfoPage.jsx'))
const MAX_DEPTH = 3
const REPLIES_PREVIEW = 3
const ARTICLES_PER_PAGE = 12


/**
 * The Prime Media public category navigation.
 *
 * Usage (after the component has been placed in the project):
 * <SiteNavigation
 *   categories={CATEGORIES}
 *   activeCategory={category}
 *   onSelectCategory={(nextCategory) => {
 *     setCategory(nextCategory)
 *     setSelectedId(null)
 *     window.history.pushState({}, '', '/')
 *   }}
 * />
 *
 * Keeps the existing App.css class names. Does not query Supabase.
 */
function SiteNavigation({
  categories = [],
  activeCategory = 'All News',
  onSelectCategory,
  onEdition,
  onReadingList,
  routeKind,
}) {
  const [menuOpen, setMenuOpen] = useState(false)

  function selectCategory(nextCategory) {
    if (typeof onSelectCategory !== 'function') return
    onSelectCategory(nextCategory)
    setMenuOpen(false)
  }

  function closeMenu() { setMenuOpen(false) }

  return (
    <nav className="navigation" aria-label="Main publication navigation">
      <div className="navigation-inner">
        <button
          type="button"
          className="mobile-menu"
          aria-expanded={menuOpen}
          aria-controls="prime-media-nav-items"
          onClick={() => setMenuOpen((previous) => !previous)}
        >
          <span aria-hidden="true">☰</span> Sections
        </button>
        <div
          id="prime-media-nav-items"
          className={menuOpen ? 'nav-items show' : 'nav-items'}
        >
          {categories.map((item) => (
            <a
              href={sectionPath(item)}
              key={item}
              className={activeCategory === item ? 'active' : ''}
              aria-current={activeCategory === item ? 'page' : undefined}
              onClick={event => { if (isOrdinaryArticleClick(event)) { event.preventDefault(); selectCategory(item) } }}
            >
              {item === 'All News' ? 'Home' : item}
            </a>
          ))}
        </div>
        <div className="nav-utility-links">
          <a href="/edition/" aria-current={routeKind === 'edition' ? 'page' : undefined} onClick={e => { if (isOrdinaryArticleClick(e)) { e.preventDefault(); closeMenu(); onEdition() } }}>ePaper</a>
          <a href="/reading-list/" aria-current={routeKind === 'saved' ? 'page' : undefined} onClick={e => { if (isOrdinaryArticleClick(e)) { e.preventDefault(); closeMenu(); onReadingList() } }}>Saved</a>
        </div>
      </div>
    </nav>
  )
}

function estimateReadingMinutes(article) {
  const source = typeof article?.body === 'string'
    ? article.body
    : Array.isArray(article?.content) ? article.content.join(' ') : ''
  const text = String(source).replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ').trim()
  const words = text ? text.split(' ').length : 0
  return Math.max(1, Math.ceil(words / 220))
}

function ArticleTools({ article }) {
  const [saved, setSaved] = useState(false)
  const [feedback, setFeedback] = useState('')
  useEffect(() => {
    const sync = () => setSaved(readSavedIds().includes(String(article?.id)))
    sync()
    window.addEventListener(READING_LIST_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(READING_LIST_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [article?.id])

  function toggleSaved() {
    try {
      const nowSaved = toggleSavedId(article.id)
      setSaved(nowSaved)
      window.dispatchEvent(new Event(READING_LIST_EVENT))
      setFeedback(nowSaved ? 'Saved to your reading list on this device.' : 'Removed from your reading list.')
    } catch { setFeedback('Your browser could not save this article.') }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href)
      setFeedback('Article link copied.')
    } catch { setFeedback('Copy is unavailable. Use one of the sharing links instead.') }
  }

  const url = typeof window !== 'undefined' ? window.location.href : ''
  const encodedUrl = encodeURIComponent(url)
  const encodedTitle = encodeURIComponent(article?.title || 'THE PRIME MEDIA')

  return (
    <div className="article-tools" aria-label="Article actions">
      <button type="button" className={saved ? 'article-tool-button is-saved' : 'article-tool-button'} onClick={toggleSaved} aria-pressed={saved}>
        <span aria-hidden="true">{saved ? '★' : '☆'}</span> {saved ? 'Saved' : 'Save story'}
      </button>
      <button type="button" className="article-tool-button" onClick={copyLink}>Copy link</button>
      <a className="article-tool-button" href={`https://wa.me/?text=${encodedTitle}%20${encodedUrl}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
      <a className="article-tool-button" href={`https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`} target="_blank" rel="noopener noreferrer">Facebook</a>
      <a className="article-tool-button" href={`https://twitter.com/intent/tweet?text=${encodedTitle}&url=${encodedUrl}`} target="_blank" rel="noopener noreferrer">X</a>
      {feedback && <span className="article-tools-feedback" role="status">{feedback}</span>}
    </div>
  )
}

function RelatedStories({ articles = [], current }) {
  const related = selectRelatedArticles(articles, current)

  if (!related.length) return null
  return (
    <section className="related-stories" aria-labelledby="related-stories-title">
      <div className="related-stories-heading"><h2 id="related-stories-title">Also read</h2></div>
      <div className="related-stories-grid">
        {related.map(item => (
          <a className="related-story-card" key={item.id} href={articlePath(item)}>
            {item.image && <img src={item.image} alt={item.imageAlt || ''} loading="lazy" decoding="async" />}
            <span>{item.category}</span><strong>{item.title}</strong>
          </a>
        ))}
      </div>
    </section>
  )
}


function ArticleEngagement({ articleId }) {
  const [visitorId, setVisitorId] = useState('')
  const [likes, setLikes] = useState(0)
  const [liked, setLiked] = useState(false)
  const [comments, setComments] = useState([])
  const [officialReplies, setOfficialReplies] = useState([])
  const [name, setName] = useState('')
  const [comment, setComment] = useState('')
  const [replyTo, setReplyTo] = useState(null)
  const [replyName, setReplyName] = useState('')
  const [replyText, setReplyText] = useState('')
  const [expandedThreads, setExpandedThreads] = useState({})
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    let id = ''
    try {
      id = localStorage.getItem('my_news_visitor_id')
      if (!id) {
        id = crypto.randomUUID()
        localStorage.setItem('my_news_visitor_id', id)
      }
    } catch { if (typeof crypto.randomUUID === 'function') id = crypto.randomUUID() }
    setVisitorId(id)
  }, [])

  const loadEngagement = useCallback(async () => {
    if (!supabase || !articleId || !visitorId) { setLoading(false); return }
    setLoading(true)
    try {
      const { data, error } = await supabase.from('article_comments').select('*').eq('article_id', articleId).eq('status', 'approved').order('created_at', { ascending: true })
      if (error) throw error
      setComments(data || [])
      const { data: officialData, error: officialError } = await supabase.rpc('prime_media_public_comment_replies', { p_article_id: String(articleId) })
      if (officialError) { console.warn('Official newsroom replies are not available yet:', officialError.message); setOfficialReplies([]) }
      else setOfficialReplies(Array.isArray(officialData) ? officialData : [])
      const { count } = await supabase.from('article_likes').select('id', { count: 'exact', head: true }).eq('article_id', articleId)
      setLikes(count || 0)
      const { data: mine } = await supabase.from('article_likes').select('id').eq('article_id', articleId).eq('visitor_id', visitorId).maybeSingle()
      setLiked(Boolean(mine))
    } catch (error) {
      console.error('Engagement loading error:', error)
      setMessage('Unable to load comments right now.')
    } finally {
      setLoading(false)
    }
  }, [articleId, visitorId])

  useEffect(() => { loadEngagement() }, [loadEngagement])

  const byId = useMemo(() => { const map = new Map(); comments.forEach((c) => map.set(c.id, c)); return map }, [comments])
  const childrenByParent = useMemo(() => {
    const map = new Map(); comments.forEach((c) => { const key = c.parent_id ?? '__root__'; if (!map.has(key)) map.set(key, []); map.get(key).push(c) }); return map
  }, [comments])

  function depthOf(comment) { let d = 0; let c = comment; while (c?.parent_id && d < 10) { c = byId.get(c.parent_id); d += 1 } return d }
  function descendantCount(comment) { let t = 0; const s = [...(childrenByParent.get(comment.id) || [])]; while (s.length) { const c = s.pop(); t += 1; s.push(...(childrenByParent.get(c.id) || [])) } return t }

  async function handleLike() {
    if (!supabase || !visitorId || liked || sending) return
    setSending(true); setMessage('')
    try {
      const { error } = await supabase.from('article_likes').insert({ article_id: articleId, visitor_id: visitorId })
      if (error) {
        if (error.code === '23505') {
          const { count } = await supabase.from('article_likes').select('id', { count: 'exact', head: true }).eq('article_id', articleId)
          setLikes(count || 0); setLiked(true); setMessage('You have already liked this article.')
        } else throw error
        return
      }
      const { count } = await supabase.from('article_likes').select('id', { count: 'exact', head: true }).eq('article_id', articleId)
      setLikes(count || 0); setLiked(true); setMessage('Thank you for liking this article!')
    } catch (error) { setMessage('Like could not be recorded.') } finally { setSending(false) }
  }

  async function handleComment(e) {
    e.preventDefault()
    const cN = name.trim(); const cC = comment.trim()
    if (cN.length < 2 || cN.length > 60) return setMessage('Name must contain 2–60 characters.')
    if (cC.length < 3 || cC.length > 2000) return setMessage('Comment must contain 3–2000 characters.')
    if (!supabase) return setMessage('Comments are offline right now.')
    setSending(true); setMessage('')
    try {
      const { error } = await supabase.from('article_comments').insert({ article_id: articleId, author_name: cN, comment: cC, status: 'pending', parent_id: null })
      if (error) throw error
      setName(''); setComment(''); setMessage('Your comment has been submitted and is awaiting approval.')
    } catch (error) { setMessage('Comment submission failed.') } finally { setSending(false) }
  }

  async function handleReply(e, parent) {
    e.preventDefault()
    const cN = replyName.trim(); const cR = replyText.trim()
    if (!parent?.id) return setMessage('Could not identify the comment.')
    if (cN.length < 2 || cN.length > 60) return setMessage('Reply name must be 2–60 characters.')
    if (cR.length < 3 || cR.length > 2000) return setMessage('Reply must be 3–2000 characters.')
    if (!supabase) return setMessage('Replies are offline.')
    if (depthOf(parent) + 1 >= MAX_DEPTH) return setMessage('Replies limited to 3 levels deep.')
    setSending(true); setMessage('')
    try {
      const { error } = await supabase.from('article_comments').insert({ article_id: articleId, author_name: cN, comment: cR, status: 'pending', parent_id: parent.id })
      if (error) throw error
      setReplyName(''); setReplyText(''); setReplyTo(null); setMessage('Reply submitted and awaiting approval.')
    } catch (error) { setMessage('Reply submission failed.') } finally { setSending(false) }
  }

  function renderReplyForm(parent) {
    return (
      <form className="reply-form" onSubmit={(e) => handleReply(e, parent)} style={{ marginTop: '12px' }}>
        <p style={{ fontSize: '12px', color: '#555', margin: '0 0 8px' }}>Replying to <strong>@{parent.author_name}</strong></p>
        <label>Your name</label>
        <input type="text" value={replyName} onChange={(e) => setReplyName(e.target.value)} minLength={2} maxLength={60} required />
        <label>Your reply</label>
        <textarea value={replyText} onChange={(e) => setReplyText(e.target.value)} minLength={3} maxLength={2000} rows={3} required />
        <button type="submit" disabled={sending}>{sending ? 'Submitting...' : 'Submit reply'}</button>
      </form>
    )
  }

  function renderComment(item, depth = 0) {
    const direct = childrenByParent.get(item.id) || []
    const official = officialReplies.filter(reply => String(reply.comment_id) === String(item.id))
    const total = descendantCount(item)
    const isExp = Boolean(expandedThreads[item.id])
    const vis = isExp ? direct : direct.slice(0, REPLIES_PREVIEW)
    const hid = direct.length - vis.length
    const par = item.parent_id ? byId.get(item.parent_id) : null
    const can = depth < MAX_DEPTH - 1

    return (
      <article className={`reader-comment depth-${depth}`} key={item.id} style={{ marginTop: '12px', marginLeft: depth > 0 ? '22px' : '0', padding: '16px', border: '1px solid #ddd', borderLeft: depth > 0 ? '3px solid #d5d5d5' : '3px solid #c91520', borderRadius: '6px', backgroundColor: '#fff' }}>
        {par && <p style={{ fontSize: '13px', color: '#777', margin: '0 0 8px' }}>↩ Replying to <strong>@{par.author_name}</strong></p>}
        <strong>{item.author_name}</strong>
        <small style={{ display: 'block', color: '#777', marginTop: '4px' }}>{new Date(item.created_at).toLocaleString()}</small>
        <p style={{ margin: '14px 0' }}>{item.comment}</p>
        {official.map(reply => <div className="official-newsroom-reply" key={reply.id}><span>THE PRIME MEDIA · OFFICIAL RESPONSE</span><p>{reply.reply}</p><small>{new Date(reply.created_at).toLocaleString('en-KE')}</small></div>)}
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap', marginTop: '12px' }}>
          {can && (
            <button type="button" onClick={() => { setReplyTo(replyTo === item.id ? null : item.id); setReplyName(''); setReplyText(''); setMessage('') }} style={{ display: 'inline-flex', background: '#c91520', color: '#fff', border: '2px solid #c91520', borderRadius: '5px', padding: '9px 20px', margin: '8px 0', cursor: 'pointer', fontSize: '14px', fontWeight: 'bold', zIndex: 2 }}>
              {replyTo === item.id ? 'Cancel reply' : '↩ Reply'}
            </button>
          )}
          {total > 0 && (
            <button type="button" onClick={() => setExpandedThreads((p) => ({ ...p, [item.id]: !p[item.id] }))} style={{ background: 'transparent', border: 'none', color: '#c91520', fontWeight: 'bold', cursor: 'pointer', padding: '8px' }}>
              {isExp ? `Collapse ${total} replies` : `Show ${total} ${total === 1 ? 'reply' : 'replies'}`}
            </button>
          )}
        </div>
        {replyTo === item.id && renderReplyForm(item)}
        {vis.length > 0 && (
          <div className="comment-replies">
            {vis.map((c) => renderComment(c, depth + 1))}
            {hid > 0 && <button type="button" onClick={() => setExpandedThreads((p) => ({ ...p, [item.id]: true }))} style={{ marginTop: '10px', background: 'transparent', border: 'none', color: '#c91520', fontWeight: 'bold', cursor: 'pointer' }}>Show {hid} more replies</button>}
          </div>
        )}
      </article>
    )
  }

  const topLevel = childrenByParent.get('__root__') || []
  const replies = comments.length - topLevel.length

  return (
    <section className="reader-engagement">
      <h2>Reader Engagement</h2>
      <div className="engagement-like">
        <div><strong>{likes}</strong> <span>{likes === 1 ? ' Like' : ' Likes'}</span></div>
        <button type="button" className={liked ? 'liked-button' : 'like-button'} onClick={handleLike} disabled={liked || sending || loading || !visitorId}>{liked ? '♥ Liked' : '♡ Like this article'}</button>
      </div>
      <div className="engagement-comments">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
          <h3>Comments ({topLevel.length}{replies > 0 && ` + ${replies} replies`})</h3>
          <button type="button" onClick={loadEngagement} disabled={loading || !visitorId}>{loading ? 'Loading...' : 'Refresh comments'}</button>
        </div>
        <form onSubmit={handleComment}>
          <label>Your name</label>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={60} required />
          <label>Your comment</label>
          <textarea value={comment} onChange={(e) => setComment(e.target.value)} minLength={3} maxLength={2000} rows={5} required />
          <button type="submit" disabled={sending}>{sending ? 'Submitting...' : 'Submit comment'}</button>
        </form>
        {message && <p className="engagement-message" role="status">{message}</p>}
        <div className="comments-list">
          {loading ? <p>Loading approved comments...</p> : topLevel.length === 0 ? <p>No approved comments yet.</p> : topLevel.map((item) => renderComment(item))}
        </div>
      </div>
    </section>
  )
}

// Convert either legacy plain text or Tiptap HTML into safe display blocks.
// Keeping blocks separate preserves existing in-article advertisement positions.
function rawArticleBody(article) {
  return sanitizePublicArticleBody(typeof article?.bodyHtml === 'string'
    ? article.bodyHtml
    : Array.isArray(article?.content)
      ? article.content.join('\n\n')
      : typeof article?.content === 'string' ? article.content : '')
}

function getArticleBodyBlocks(article) {
  if (!article) return []
  const rawBody = rawArticleBody(article)

  if (!rawBody.trim()) return []

  const hasHtml = /<\/?(?:p|h[1-6]|ul|ol|li|blockquote|img|figure|div|a|strong|em|u|br)\b/i.test(rawBody)

  if (!hasHtml) {
    return rawBody.split(/\n\s*\n/).map(text => text.trim())
      .filter(Boolean).map(text => ({ text }))
  }

  const sanitized = DOMPurify.sanitize(rawBody)
  const documentFragment = new DOMParser().parseFromString(sanitized, 'text/html')

  return Array.from(documentFragment.body.childNodes)
    .map(node => {
      if (node.nodeType === 3) {
        const text = node.textContent?.trim()
        return text ? { text } : null
      }
      return node.nodeType === 1 ? { html: node.outerHTML } : null
    })
    .filter(Boolean)
}

function PublicSite() {
  const { articles, loading, error, refresh, usingFallback } = useLiveArticles()
  const [category, setCategory] = useState('All News')
  const [search, setSearch] = useState('')
  const [savedOnly, setSavedOnly] = useState(false)
  const [savedIds, setSavedIds] = useState(readSavedIds)
  const [allowStatistics, setAllowStatistics] = useState(statisticsAllowed)
  const [statisticsMessage, setStatisticsMessage] = useState('')
  useEffect(() => {
    const sync = () => setSavedIds(readSavedIds())
    window.addEventListener(READING_LIST_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(READING_LIST_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])
  const [visibleCount, setVisibleCount] = useState(ARTICLES_PER_PAGE)
  const [selectedId, setSelectedId] = useState(null)
  const [routeKind, setRouteKind] = useState(() => readPublicRoute(window.location).type)
  const [editionDay, setEditionDay] = useState(() => readPublicRoute(window.location).date || '')
  const [detail, setDetail] = useState(null)
  const [detailRetry, setDetailRetry] = useState(0)
  const [articleNotFound, setArticleNotFound] = useState(false)
  const [advertisements, setAdvertisements] = useState([])
  const [overlayClosed, setOverlayClosed] = useState(false)

  // Part 44 fix: read PUBLIC Supabase settings with explicit diagnostics.
  // Browser clients use the publishable/anon key only. No privileged key is needed.
  const DEFAULT_BREAKING_SETTINGS = {
    animation_enabled: true,
    animation_style: 'pulse',
    animation_speed: 5,
    ticker_enabled: true,
    sparks_enabled: true,
    sound_enabled: false
  }
  const [breakingSettings, setBreakingSettings] = useState(DEFAULT_BREAKING_SETTINGS)
  const [breakingSettingsStatus, setBreakingSettingsStatus] = useState('loading')
  const [breakingSettingsError, setBreakingSettingsError] = useState('')
  const [breakingSettingsUpdatedAt, setBreakingSettingsUpdatedAt] = useState(null)
  // Diagnostics are only visible on /?debugBreaking=1, not to ordinary readers.
  const showBreakingDiagnostics = typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('debugBreaking') === '1'

  const refreshBreakingSettings = useCallback(async () => {
    if (!supabase) {
      setBreakingSettingsStatus('error')
      setBreakingSettingsError('Supabase client is missing')
      return
    }
    try {
      const { data, error } = await supabase
        .from('newsroom_breaking_animation_settings')
        .select('animation_enabled,animation_style,animation_speed,ticker_enabled,sparks_enabled,sound_enabled,updated_at')
        .eq('id', 1)
        .maybeSingle()
      if (error) throw error
      if (!data) throw new Error('No animation settings row was returned (id = 1)')
      setBreakingSettings({
        animation_enabled: data.animation_enabled,
        animation_style: data.animation_style,
        animation_speed: data.animation_speed,
        ticker_enabled: data.ticker_enabled,
        sparks_enabled: data.sparks_enabled,
        sound_enabled: data.sound_enabled
      })
      setBreakingSettingsUpdatedAt(data.updated_at || null)
      setBreakingSettingsStatus('connected')
      setBreakingSettingsError('')
    } catch (error) {
      console.warn('Breaking News settings read failed:', error)
      setBreakingSettingsStatus('error')
      setBreakingSettingsError(error.message || 'Could not read settings')
    }
  }, [])

  useEffect(() => {
    refreshBreakingSettings()
    const onFocus = () => refreshBreakingSettings()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshBreakingSettings()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    // Polling fallback if Realtime is not enabled for the settings table.
    const interval = window.setInterval(refreshBreakingSettings, 45000)
    const channel = supabase?.channel('prime-breaking-animation-settings')
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'newsroom_breaking_animation_settings'
      }, () => refreshBreakingSettings())
      .subscribe()
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
      window.clearInterval(interval)
      if (channel && supabase) supabase.removeChannel(channel)
    }
  }, [refreshBreakingSettings])

  // Only user-initiated audio: browsers prohibit unsolicited autoplay.
  function playBreakingSound() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext
    if (!AudioContextClass) return
    const context = new AudioContextClass()
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.type = 'sine'
    oscillator.frequency.setValueAtTime(660, context.currentTime)
    oscillator.frequency.setValueAtTime(880, context.currentTime + 0.12)
    gain.gain.setValueAtTime(0.001, context.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.045, context.currentTime + 0.015)
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.3)
    oscillator.connect(gain)
    gain.connect(context.destination)
    oscillator.start()
    oscillator.stop(context.currentTime + 0.31)
    oscillator.onended = () => { context.close() }
  }


  // --- STEP 6 APPLIED HERE ---
  useEffect(() => {
    if (!supabase) return

    let mounted = true

    async function loadAdvertisements() {
      try {
        const { data, error } = await supabase
          .from('ads')
          .select('*')
          .eq('is_active', true)

        if (error) throw error

        const now = Date.now()

        const validAds = (data || []).filter(ad => {
          if (!ad.is_active || !ad.media_url) return false

          const start = ad.start_date
            ? new Date(`${String(ad.start_date).slice(0, 10)}T00:00:00.000Z`).getTime()
            : null

          const end = ad.end_date
            ? new Date(`${String(ad.end_date).slice(0, 10)}T23:59:59.999Z`).getTime()
            : null

          return (
            (start === null || start <= now) &&
            (end === null || end >= now)
          )
        })

        if (mounted) {
          setAdvertisements(validAds)
        }
      } catch (error) {
        console.error('Advertisement loading error:', error)
      }
    }

    // Load advertisements when the website opens.
    loadAdvertisements()

    // Listen for administrator changes in Supabase.
    const channel = supabase
      .channel('public-advertisement-updates')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'ads'
        },
        () => {
          loadAdvertisements()
        }
      )
      .subscribe(status => {
        console.log('Advertisement live updates:', status)
      })

    return () => {
      mounted = false
      supabase.removeChannel(channel)
    }
  }, [])
  // ---------------------------

  // Split advertisements by position
  const headerTopAds = advertisements.filter(
    ad => ad.placement === 'header_top' &&
      ad.display_style !== 'overlay'
  )

  const headerBottomAds = advertisements.filter(
    ad => ['header_bottom', 'header'].includes(ad.placement) &&
      ad.display_style !== 'overlay'
  )

  const sidebarAds = advertisements.filter(
    ad => ad.placement === 'sidebar' &&
      ad.display_style !== 'overlay'
  )

  const articleAds = advertisements.filter(
    ad => ['article', 'article_middle'].includes(ad.placement) &&
      ad.display_style !== 'overlay'
  )

  const articleTopAds = advertisements.filter(
    ad => ad.placement === 'article_top' && ad.display_style !== 'overlay'
  )

  const articleBottomAds = advertisements.filter(
    ad => ad.placement === 'article_bottom' && ad.display_style !== 'overlay'
  )

  const overlayAd = advertisements.find(
    ad => ad.display_style === 'overlay' ||
      ad.placement === 'overlay'
  )

  const selectedMeta = useMemo(() => (selectedId ? articles.find((a) => a.id === selectedId) : null), [articles, selectedId])
  const detailKey = selectedMeta ? selectedMeta.id + ':' + selectedMeta.dateModified : ''
  const selected = useMemo(() => selectedMeta ? { ...selectedMeta, content: detail?.key === detailKey ? detail.content || [] : [] } : null, [selectedMeta, detail, detailKey])
  const detailReady = !!detailKey && detail?.key === detailKey && !detail.error
  const detailError = detail?.key === detailKey ? detail?.error : ''
  useEffect(() => {
    if (!detailKey) return
    let current = true
    setDetail(null)
    fetchArticleBody(selectedId).then(content => {
      if (current) setDetail({key:detailKey, content})
    }).catch(error => {
      if (current) setDetail({key:detailKey, error:error.message || 'Unable to load this story.'})
    })
    return () => { current = false }
  }, [selectedId, detailKey, detailRetry])
  const articleBodyBlocks = useMemo(() => getArticleBodyBlocks(selected), [selected])
  useEffect(() => {
    if (!supabase || !selectedId || !detailReady || !allowStatistics) return
    let identity
    try { identity = readershipIdentity(window.localStorage, window.sessionStorage, () => crypto.randomUUID()) } catch { return }
    if (!identity) return
    // Existing database RPC checks that the article is public and de-duplicates one view per session.
    supabase.rpc('record_article_view', {p_article_id:selectedId,p_visitor_id:identity.visitorId,p_session_id:identity.sessionId})
      .then(({error}) => { if (error) console.warn('Readership count not recorded:', error.message) })
      .catch(() => {})
  }, [selectedId, detailReady, allowStatistics])

  // Keep metadata, canonical URL and NewsArticle structured data aligned with
  // the actual published story. New URLs are readable /news/:slug paths;
  // legacy hash links remain resolvable for existing shares and bookmarks.
  useEffect(() => {
    const seo = buildPublicSeo(selected, window.location.origin)
    if (!selected && routeKind === 'section') { seo.title = category + ' news | THE PRIME MEDIA'; seo.description = 'Latest published ' + category.toLowerCase() + ' stories from THE PRIME MEDIA.'; seo.canonical = window.location.origin + sectionPath(category) }
    if (!selected && routeKind === 'edition') { seo.title = 'Daily ePaper | THE PRIME MEDIA'; seo.canonical = window.location.origin + '/edition/' }
    if (!selected && routeKind === 'saved') { seo.title = 'Your reading list | THE PRIME MEDIA'; seo.canonical = window.location.origin + '/reading-list/' }
    document.title = seo.title

    const setMeta = (attribute, key, value) => {
      const selector = `meta[${attribute}="${key}"]`
      let element = document.head.querySelector(selector)
      if (!element) {
        element = document.createElement('meta')
        element.setAttribute(attribute, key)
        element.dataset.newsroomDynamic = 'true'
        document.head.appendChild(element)
      }
      element.setAttribute('content', value)
    }
    setMeta('name', 'description', seo.description)
    setMeta('name', 'robots', routeKind === 'saved' || (routeKind !== 'article' && Boolean(search.trim())) || (routeKind === 'article' && articleNotFound && !loading && !error) || (routeKind === 'edition' && Boolean(editionDay)) ? 'noindex,follow' : 'index,follow')
    setMeta('property', 'og:type', selected ? 'article' : 'website')
    setMeta('property', 'og:site_name', 'THE PRIME MEDIA')
    setMeta('property', 'og:title', seo.title)
    setMeta('property', 'og:description', seo.description)
    setMeta('property', 'og:url', seo.canonical)
    setMeta('name', 'twitter:card', seo.image ? 'summary_large_image' : 'summary')
    setMeta('name', 'twitter:title', seo.title)
    setMeta('name', 'twitter:description', seo.description)
    if (seo.image) {
      setMeta('property', 'og:image', seo.image)
      setMeta('property', 'og:image:alt', selected?.imageAlt || selected?.title || 'THE PRIME MEDIA')
      setMeta('name', 'twitter:image', seo.image)
    } else {
      document.head.querySelector('meta[property="og:image"]')?.remove()
      document.head.querySelector('meta[property="og:image:alt"]')?.remove()
      document.head.querySelector('meta[name="twitter:image"]')?.remove()
    }

    let canonical = document.head.querySelector('link[rel="canonical"]')
    if (!canonical) {
      canonical = document.createElement('link')
      canonical.rel = 'canonical'
      document.head.appendChild(canonical)
    }
    canonical.href = seo.canonical

    let structured = document.getElementById('prime-media-structured-data')
    if (!structured) {
      structured = document.createElement('script')
      structured.id = 'prime-media-structured-data'
      structured.type = 'application/ld+json'
      document.head.appendChild(structured)
    }
    structured.textContent = safeJsonLd(seo.structuredData)

    const removeArticleMeta = ['article:published_time', 'article:modified_time', 'article:section']
    for (const key of removeArticleMeta) document.head.querySelector(`meta[property="${key}"]`)?.remove()
    if (selected && seo.published) setMeta('property', 'article:published_time', seo.published)
    if (selected && seo.modified) setMeta('property', 'article:modified_time', seo.modified)
    if (selected?.category) setMeta('property', 'article:section', selected.category)
  }, [selected, routeKind, category, search, editionDay, articleNotFound, loading, error])

  useEffect(() => {
    const sync = () => {
      const route = readPublicRoute(window.location)
      const match = findArticleForRoute(articles, route)
      setRouteKind(route.type)
      if (route.type !== 'article') { setCategory(route.category || 'All News'); setSavedOnly(route.type === 'saved'); setSearch(route.search || ''); setEditionDay(route.date || '') }
      setSelectedId(match ? String(match.id) : null)
      setArticleNotFound(route.type === 'article' && !loading && !error && !match)
    }
    sync()
    window.addEventListener('hashchange', sync)
    window.addEventListener('popstate', sync)
    return () => {
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('popstate', sync)
    }
  }, [articles, loading, error])

  const filtered = useMemo(() => filterPublicStories(articles, {category, search, savedIds:savedOnly ? savedIds : null}), [articles, category, search, savedOnly, savedIds])
  const featured = filtered.find((a) => a.featured) || filtered[0]
  const showFeatured = Boolean(featured && routeKind === 'home' && !savedOnly && !search && category === 'All News')
  const gridArticles = useMemo(() => showFeatured ? filtered.filter(a => a.id !== featured.id) : filtered, [filtered, showFeatured, featured])
  const visibleArticles = useMemo(() => gridArticles.slice(0, visibleCount), [gridArticles, visibleCount])
  const remainingCount = Math.max(0, gridArticles.length - visibleCount)
  useEffect(() => { setVisibleCount(ARTICLES_PER_PAGE) }, [category, search, savedOnly])
  const breakingArticle = articles.find((article) => article.breaking)
  const breakingSpeed = Math.max(1, Math.min(10, Number(breakingSettings.animation_speed) || 5))
  const breakingMotion = breakingSettings.animation_enabled && breakingSettings.animation_style !== 'none'
  const breakingClass = [
    'prime-breaking-alert',
    breakingMotion ? `prime-breaking-${breakingSettings.animation_style}` : 'prime-breaking-static',
    breakingSettings.ticker_enabled && breakingMotion ? 'prime-breaking-moving' : 'prime-breaking-still',
    breakingSettings.sparks_enabled && breakingMotion ? 'prime-breaking-sparks-on' : 'prime-breaking-sparks-off'
  ].join(' ')
  const breakingStyle = {
    '--prime-ticker-duration': `${Math.max(7, 28 - breakingSpeed * 2)}s`,
    '--prime-pulse-duration': `${Math.max(0.5, 2.5 - breakingSpeed * 0.16)}s`
  }

  const currentIndex = useMemo(() => articles.findIndex((a) => a.id === selectedId), [articles, selectedId])

  const open = (a) => { if (a?.id) { setSearch(''); setSelectedId(String(a.id)); setRouteKind('article'); setArticleNotFound(false); window.history.pushState({}, '', articlePath(a)); window.scrollTo({ top: 0, behavior: 'smooth' }) } }
  const browseCategory = (nextCategory = 'All News', readingList = false) => {
    setCategory(nextCategory); setSavedOnly(readingList); setSearch(''); setEditionDay('')
    setSelectedId(null); setRouteKind(readingList ? 'saved' : nextCategory === 'All News' ? 'home' : 'section'); setArticleNotFound(false)
    window.history.pushState({}, '', readingList ? '/reading-list/' : sectionPath(nextCategory))
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const changeSearch = (value) => {
    setSearch(value)
    const params = new URLSearchParams(window.location.search)
    if (value.trim()) params.set('q', value); else params.delete('q')
    window.history.replaceState({}, '', window.location.pathname + (params.size ? '?' + params.toString() : ''))
  }
  const openEdition = (date = '') => {
    setEditionDay(date); setSelectedId(null); setRouteKind('edition'); setArticleNotFound(false)
    setSavedOnly(false); setCategory('All News'); setSearch('')
    window.history.pushState({}, '', editionPath(date))
    window.scrollTo({ top:0, behavior:'smooth' })
  }
  const close = () => browseCategory()
  const openReadingList = () => browseCategory('All News', true)
  const openLink = (event, article) => {
    if (!isOrdinaryArticleClick(event)) return
    event.preventDefault()
    open(article)
  }


  return (
    <div className={`site public-launch ${routeKind === 'edition' ? 'edition-page' : ''}`}>
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <div className="publication-strip"><span>Kenya · Africa · The world</span><span><a href="/about/">About</a> <a href="/contact/">Contact</a> <a href="/advertise/">Advertise</a></span></div>
      <header className="masthead">
        <button className="brand" type="button" onClick={close}>
          THE PRIME MEDIA
        </button>
        <p>Independent journalism. Informed communities.</p>
        <div className="header-links">
          <span>{new Date().toLocaleDateString('en-GB', {
            weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Nairobi'
          })}</span>
          <a href="/admin">Newsroom sign in</a>
        </div>
      </header>

      <SiteNavigation
        categories={NEWS_SECTIONS}
        activeCategory={routeKind === 'edition' || savedOnly ? '' : category}
        onSelectCategory={browseCategory} onEdition={openEdition} onReadingList={openReadingList} routeKind={routeKind}
      />

      {headerTopAds.map(ad => (
        <TrackedAdvertisement key={ad.id} ad={ad} />
      ))}

      {/* Animated breaking-news alert: only indicates LIVE for explicitly live-tagged stories. */}
      <style>{`
        .prime-breaking-alert {
          position: relative; isolation: isolate; display: flex; align-items: center;
          gap: 14px; overflow: hidden; padding: 10px 18px;
          background: linear-gradient(110deg, #6e0810, #b31220 48%, #850b19);
          color: #fff; border-bottom: 3px solid #f7c454;
          box-shadow: 0 3px 14px rgba(114, 10, 20, 0.2);
        }
        .prime-breaking-alert::after {
          content: ''; position: absolute; pointer-events: none; inset: 0;
          background: linear-gradient(100deg, transparent 35%, rgba(255,255,255,.14) 48%, transparent 62%);
          transform: translateX(-120%); animation: prime-alert-sheen 9s ease-in-out infinite;
        }
        .prime-breaking-label {
          z-index: 1; flex: 0 0 auto; display: inline-flex; align-items: center;
          gap: 7px; background: #fff; color: #a00a19; padding: 7px 11px;
          font-size: .76rem; font-weight: 900; letter-spacing: .06em; border-radius: 4px;
          white-space: nowrap;
        }
        .prime-breaking-pulse { width: 9px; height: 9px; border-radius: 50%; background: #e11d48;
          box-shadow: 0 0 0 0 rgba(225,29,72,.65); animation: prime-alert-pulse var(--prime-pulse-duration, 2s) ease-out infinite; }
        .prime-breaking-ticker { position: relative; z-index: 1; flex: 1; min-width: 0;
          overflow: hidden; white-space: nowrap; }
        .prime-breaking-story { display: inline-block; color: #fff; font-size: .98rem;
          font-weight: 700; text-decoration: none; border: 0; background: transparent;
          padding: 6px 12px; cursor: pointer; white-space: nowrap;
          animation: prime-alert-scroll var(--prime-ticker-duration, 17s) linear infinite; }
        .prime-breaking-story:hover, .prime-breaking-story:focus-visible {
          text-decoration: underline; animation-play-state: paused; outline-offset: -2px;
        }
        .prime-breaking-live { z-index: 1; flex-shrink: 0; display: flex;
          align-items: center; gap: 6px; border: 1px solid #ffd98c; border-radius: 4px;
          padding: 5px 8px; color: #ffe8af; font-size: .75rem; font-weight: 900; }
        .prime-breaking-spark { font-size: 1.15rem; animation: prime-alert-glow var(--prime-pulse-duration, 2s) ease-in-out infinite; }
        /* Admin-controlled styles and visitor accessibility preferences */
        .prime-breaking-static::after, .prime-breaking-static .prime-breaking-pulse,
        .prime-breaking-static .prime-breaking-story, .prime-breaking-static .prime-breaking-spark,
        .prime-breaking-still .prime-breaking-story, .prime-breaking-sparks-off .prime-breaking-spark {
          animation: none !important;
        }
        .prime-breaking-still .prime-breaking-story { white-space: normal; }
        .prime-breaking-still .prime-breaking-ticker { white-space: normal; }
        .prime-breaking-sparks-off .prime-breaking-spark { display: none; }
        .prime-breaking-static .prime-breaking-label { box-shadow: none; }
        .prime-breaking-flash { animation: prime-alert-flash var(--prime-pulse-duration, 2s) ease-in-out infinite; }
        .prime-breaking-glow { animation: prime-alert-halo var(--prime-pulse-duration, 2s) ease-in-out infinite; }
        .prime-breaking-glow .prime-breaking-label { box-shadow: 0 0 12px 2px rgba(255,215,106,.8); }
        .prime-breaking-pulse .prime-breaking-label { box-shadow: 0 0 0 2px rgba(255,255,255,.16); }
        @keyframes prime-alert-flash { 50% { background-color: #ee2738; } }
        @keyframes prime-alert-halo { 0%,100% {box-shadow:inset 0 0 0 rgba(255,193,59,0), 0 2px 6px rgba(114,10,20,.15);} 50% { box-shadow:inset 0 0 40px rgba(255,193,59,.45), 0 0 26px rgba(255,193,59,.9); } }
        @keyframes prime-alert-pulse { 70% { box-shadow: 0 0 0 8px rgba(225,29,72,0); } 100% { box-shadow: 0 0 0 0 rgba(225,29,72,0); } }
        @keyframes prime-alert-sheen { 0%,72% {transform: translateX(-120%);} 100% {transform: translateX(120%);} }
        @keyframes prime-alert-scroll { 0% { transform: translateX(100vw); } 100% { transform: translateX(-110%); } }
        @keyframes prime-alert-glow { 50% {opacity:.55; transform:scale(.85);} }
        @media (max-width: 620px) { .prime-breaking-alert {gap: 8px;padding:8px;}
          .prime-breaking-label {padding:7px;font-size:.63rem;} .prime-breaking-story {font-size:.83rem;}
          .prime-breaking-live {font-size:.65rem;padding:4px;} }
        @media (prefers-reduced-motion: reduce) {
          .prime-breaking-alert, .prime-breaking-alert::after,.prime-breaking-pulse,.prime-breaking-story,.prime-breaking-spark { animation: none !important; }
          .prime-breaking-story { white-space: normal; }
          .prime-breaking-ticker { white-space: normal; }
        }
      `}</style>
      {breakingArticle && <div className={breakingClass} style={breakingStyle} role="region" aria-label="Breaking news alert">
        <span className="prime-breaking-label">
          <span className="prime-breaking-pulse" aria-hidden="true" />
          BREAKING NEWS
        </span>
        <div className="prime-breaking-ticker">
          {breakingArticle ? (
            <a
              className="prime-breaking-story"
              href={articlePath(breakingArticle)}
              onClick={event => openLink(event, breakingArticle)}
              title="Open breaking story"
            >
              <span className="prime-breaking-spark" aria-hidden="true">✦</span>{' '}
              {breakingArticle.title} {' '} <span aria-hidden="true">↗</span>
            </a>
          ) : (
            <span style={{display:'inline-block',padding:'6px 10px',fontWeight:600}}>
              Latest verified news from Kenya, Africa and around the world
            </span>
          )}
        </div>
        {breakingArticle && (breakingArticle.is_live === true || breakingArticle.live === true || breakingArticle.live_status === 'live') && (
          <span className="prime-breaking-live" title="Story marked as live by the newsroom">
            <span className="prime-breaking-spark" aria-hidden="true">●</span> LIVE
          </span>
        )}
        {Boolean(breakingSettings.sound_enabled) && breakingArticle && (
          <button
            type="button"
            onClick={playBreakingSound}
            title="Play breaking-news alert sound"
            aria-label="Play breaking-news alert sound"
            style={{ zIndex: 1, border: '1px solid #ffe8af', background: 'transparent', color: '#fff', borderRadius: 4, cursor: 'pointer', padding: '5px 8px' }}
          >🔊</button>
        )}
      </div>}

      {showBreakingDiagnostics && (
        <section style={{ padding: '12px 18px', background: '#f4f7ff', color: '#132647', fontSize: 14 }} aria-live="polite">
          <strong>Breaking settings connection: {breakingSettingsStatus}</strong>
          <div>Style: {breakingSettings.animation_style} | Enabled: {String(breakingSettings.animation_enabled)} | Speed: {breakingSettings.animation_speed} | Ticker: {String(breakingSettings.ticker_enabled)} | Sparks: {String(breakingSettings.sparks_enabled)}</div>
          {breakingSettingsUpdatedAt && <div>Saved in Supabase: {new Date(breakingSettingsUpdatedAt).toLocaleString()}</div>}
          {breakingSettingsError && <div style={{ color: '#a21c26' }}>Error: {breakingSettingsError}</div>}
          <button type="button" onClick={refreshBreakingSettings}>Reload breaking settings</button>
        </section>
      )}

      {headerBottomAds.map(ad => (
        <TrackedAdvertisement key={ad.id} ad={ad} />
      ))}

      <div className={`page-layout launch-layout ${routeKind === 'article' || routeKind === 'edition' ? 'launch-wide' : ''}`}>
        <main className="main-content" id="main-content" tabIndex={-1}>
          {!supabase && <div className="notice">Supabase is not configured. Live news and newsroom functions are unavailable.</div>}
          {usingFallback && supabase && <div className="notice">Showing cached stories while we reconnect.</div>}
          {error && <div className="notice" role="status">{articles.length ? 'Showing the last available news. Retrying the live connection.' : 'News is temporarily unavailable. Please try again shortly.'}</div>}

          {routeKind === 'edition' ? <DailyEdition articles={articles} date={editionDay} loading={loading} onDate={openEdition} onOpen={openLink} /> : routeKind === 'article' && (loading || error) && !selected ? (
            <section className="article-reader" role="status" aria-live="polite"><h1>{error ? 'Unable to retrieve story' : 'Loading story…'}</h1><p>{error ? 'The live connection is temporarily unavailable.' : 'Retrieving the published article.'}</p>{error && <button className="primary-button" onClick={refresh}>Retry</button>}</section>
          ) : articleNotFound ? (
            <section className="article-reader" role="status">
              <span className="category-label">404 · Story unavailable</span>
              <h1>This story could not be found</h1>
              <p>The article may have moved or is no longer published.</p>
              <button type="button" className="primary-button" onClick={close}>Return to latest news</button>
            </section>
          ) : selected ? (
            <article className="article-reader">
              <nav className="article-breadcrumbs" aria-label="Breadcrumb">
                <a href="/" onClick={event => { event.preventDefault(); close() }}>Home</a><span aria-hidden="true">/</span>
                <button type="button" onClick={() => browseCategory(selected.category)}>{selected.category}</button><span aria-hidden="true">/</span>
                <span aria-current="page">Article</span>
              </nav>
              <button className="back-link" onClick={close}>← Back to news</button>
              <span className="category-label">{selected.category}</span>
              <h1>{selected.title}</h1>
              <p className="article-meta">By {selected.author} · {formatPublishedDate(selected.datePublished || selected.date) || 'Publication time unavailable'}{detailReady && ` · ${estimateReadingMinutes(selected)} min read`}</p>
              <ArticleTools article={selected} />
              <button type="button" className="back-link reading-list-link" onClick={openReadingList}>View reading list</button>
              <ArticlePhoto article={selected} />
              {selected.video && <div className="video-frame"><iframe src={selected.video} title={selected.title} allowFullScreen /></div>}
              {detailReady && selected.summary && !summaryRepeatsBody(rawArticleBody(selected), selected.summary) && <div className="article-summary">{selected.summary}</div>}
              {articleTopAds.map(ad => (
                <TrackedAdvertisement key={`article-top-${ad.id}`} ad={ad} />
              ))}
              <div className="article-body">
                {!detailReady && <div role="status" className="notice">{detailError ? <>{detailError} <button type="button" onClick={() => setDetailRetry(n => n+1)}>Retry</button></> : 'Loading full article…'}</div>}
                {detailReady && articleBodyBlocks.length === 0 && <p role="status">The full article text is unavailable.</p>}
                {detailReady && articleBodyBlocks.map((block, i) => {
                  const position = i + 1
                  const matchingAds = articleAds.filter(
                    ad => Number(ad.article_position || 3) === position
                  )

                  return (
                    <div key={`article-block-${i}`}>
                      {block.html
                        ? <div className="article-rich-text" dangerouslySetInnerHTML={{ __html: block.html }} />
                        : <p>{block.text}</p>
                      }
                      {matchingAds.map(ad => (
                        <TrackedAdvertisement key={`${ad.id}-${position}`} ad={ad} />
                      ))}
                    </div>
                  )
                })}
              </div>
              {articleBottomAds.map(ad => (
                <TrackedAdvertisement key={`article-bottom-${ad.id}`} ad={ad} />
              ))}
              {(selected.tags || []).length > 0 && <div className="article-tags" aria-label="Article topics">{selected.tags.map(tag => <span key={tag}>#{tag}</span>)}</div>}
              <RelatedStories articles={articles} current={selected} />
              <ArticleEngagement key={selected.id} articleId={selected.id} />
              <div className="article-navigation">
                <button disabled={currentIndex <= 0} onClick={() => currentIndex > 0 && open(articles[currentIndex - 1])}>← Previous article</button>
                <button disabled={currentIndex < 0 || currentIndex >= articles.length - 1} onClick={() => currentIndex >= 0 && currentIndex < articles.length - 1 && open(articles[currentIndex + 1])}>Next article →</button>
              </div>

            </article>
          ) : (
            <>
              <div className="search-box public-search-box"><label className="sr-only" htmlFor="prime-public-search">Search published news</label><input id="prime-public-search" type="search" aria-label="Search published news" value={search} onChange={(e) => changeSearch(e.target.value)} placeholder={savedOnly ? "Search saved stories…" : "Search headlines, topics and sections…"} />{search && <button type="button" onClick={() => changeSearch('')} aria-label="Clear search">Clear</button>}<button type="button" className="reading-list-toggle" aria-pressed={savedOnly} onClick={savedOnly ? close : openReadingList}>{savedOnly ? "All news" : "☆ Saved"}</button></div>
              {loading && <p>Loading latest news...</p>}
              {showFeatured && (
                <section className={`featured-story ${featured.image ? '' : 'lead-text-only'}`}>
                  <span className="category-label">{featured.category}</span>
                  <h1><a href={articlePath(featured)} onClick={event => openLink(event, featured)}>{featured.title}</a></h1>
                  <p>{featured.summary}</p>
                  <a className="primary-button" href={articlePath(featured)} onClick={event => openLink(event, featured)}>Read full story →</a>
                  {featured.image ? <a className="featured-story-media" href={articlePath(featured)} onClick={event => openLink(event, featured)} aria-label={featured.title}><img src={featured.image} alt={featured.imageAlt || featured.title} loading="eager" fetchPriority="high" decoding="async" /></a> : null}
                </section>
              )}
              {(!showFeatured || gridArticles.length > 0) && <h2 className="section-title" id="latest-news">{savedOnly ? 'Your reading list' : category === 'All News' ? 'Latest news' : category}</h2>}
              {!loading && filtered.length === 0 && (
                <section className="public-empty-state" aria-live="polite">
                  <h3>{savedOnly ? 'No saved stories here' : search ? 'No matching stories found' : 'Fresh reporting is on its way'}</h3>
                  <p>{savedOnly ? 'Save published stories for later using the Save story button in any article. Your list is stored on this device.' : search ? `We could not find a published story matching “${search}”. Try another keyword or browse a section.` : 'There are no published stories in this section at the moment. Check back soon for verified reporting and updates.'}</p>
                  {search ? <button type="button" className="primary-button" onClick={() => changeSearch('')}>Clear search</button> : <button type="button" className="primary-button" onClick={() => { close(); refresh() }}>Browse latest news</button>}
                </section>
              )}
              <div className="article-grid">
                {visibleArticles.map((a) => (
                  <article className="news-card" key={a.id}>
                    {a.image && <a className="news-card-image" href={articlePath(a)} onClick={event => openLink(event, a)} aria-label={a.title}><img src={a.image} alt={a.imageAlt || a.title} loading="lazy" decoding="async" /></a>}
                    <div className="card-content">
                      <span className="category-label">{a.category}</span>
                      <h3><a href={articlePath(a)} onClick={event => openLink(event, a)}>{a.title}</a></h3>
                      <p>{a.summary}</p>
                      <div className="news-card-meta"><span>{formatPublishedDate(a.datePublished || a.date) || 'Latest'}</span></div>
                      <a className="article-link" href={articlePath(a)} onClick={event => openLink(event, a)}>Read story <span aria-hidden="true">→</span></a>
                    </div>
                  </article>
                ))}
              </div>
              {remainingCount > 0 && (
                <div style={{ display: 'flex', justifyContent: 'center', margin: '24px 0' }}>
                  <button
                    type="button"
                    className="refresh-button"
                    onClick={() => setVisibleCount(count => count + ARTICLES_PER_PAGE)}
                    aria-label={`Load more news articles. ${remainingCount} remaining`}
                  >
                    Load more stories ({remainingCount} remaining)
                  </button>
                </div>
              )}
              {!loading && gridArticles.length > ARTICLES_PER_PAGE && (
                <p aria-live="polite" style={{ textAlign: 'center', fontSize: '0.9rem', opacity: 0.75 }}>
                  Showing {visibleArticles.length} of {gridArticles.length} additional articles
                </p>
              )}
              <button className="refresh-button" onClick={refresh}>Refresh news</button>
            </>
          )}
        </main>

        {routeKind !== 'article' && routeKind !== 'edition' && <aside className="sidebar right-sidebar discovery-rail">
          <section className="edition-promo"><span className="category-label">DAILY EDITION</span><h2>Your news, in one edition.</h2><p>Browse published stories by date. Read online or print a free edition.</p><a href="/edition/" onClick={event => { if (isOrdinaryArticleClick(event)) { event.preventDefault(); openEdition() } }}>Open the ePaper →</a>{availableEditions(articles).length > 0 && <small>Latest edition: {availableEditions(articles)[0]}</small>}</section>
          <section className="section-directory"><h2>Explore sections</h2>{NEWS_SECTIONS.slice(1).map(c => <a key={c} href={sectionPath(c)} onClick={event => { if (isOrdinaryArticleClick(event)) { event.preventDefault(); browseCategory(c) } }}><span>{c}</span><span>{articles.filter(a => a.category === c).length}</span></a>)}</section>
          <div className="side-box"><h3>OUR NEWSROOM</h3><a href="/editorial-standards/">Editorial standards</a><br/><a href="/corrections/">Request a correction</a><br/><a href="/advertise/">Advertise with us</a></div>
          {sidebarAds.map(ad => <TrackedAdvertisement key={ad.id} ad={ad} />)}
        </aside>}
      </div>

      {!overlayClosed && overlayAd && (
        <div className="news-advertisement-overlay">
          <TrackedAdvertisement ad={overlayAd} onClose={() => setOverlayClosed(true)} />
        </div>
      )}

      <Suspense fallback={null}>
        <PrivateReaderChat />
      </Suspense>

      <footer className="footer">
        <div className="footer-brand-block">
          <span className="footer-brand-mark" aria-hidden="true">PM</span>
          <div><h2>THE PRIME MEDIA</h2><p>Independent journalism. Informed communities.</p></div>
        </div>
        <nav className="footer-navigation" aria-label="Publication information">
          <div><strong>Explore</strong><button type="button" onClick={close}>Latest news</button><a href="/reading-list/">Reading list</a><a href="/edition/">Daily ePaper</a></div>
          <div><strong>Our newsroom</strong><a href="/about/">About</a><a href="/editorial-standards/">Editorial standards</a><a href="/corrections/">Corrections</a></div>
          <div><strong>Connect</strong><a href="/contact/">Contact</a><a href="/advertise/">Advertise</a><a href="/admin">Newsroom sign in</a></div>
        </nav>
        <details className="reader-statistics"><summary>Reader statistics preferences</summary><p>Optional readership counting records a random browser identifier, tab session, article ID and visit time. It helps the newsroom understand which articles are read. Switching it off stops new readership counts from this browser; it does not remove previous records.</p><label><input type="checkbox" checked={allowStatistics} onChange={event => { if (setStatisticsPreference(event.target.checked)) {setAllowStatistics(event.target.checked);setStatisticsMessage('Preference saved.')} else setStatisticsMessage('This browser could not save your preference.') }} /> Allow article readership statistics</label>{statisticsMessage && <p role="status">{statisticsMessage}</p>}</details>
        <div className="footer-bottom"><span>© {new Date().getFullYear()} THE PRIME MEDIA</span><button type="button" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>Back to top ↑</button></div>
      </footer>
    </div>
  )
}

export default function App() {
  const path = window.location.pathname
  const infoPath = path.replace(/\/+$/, '').replace(/^\//, '')
  const infoPages = new Set(['about', 'editorial-standards', 'corrections', 'contact', 'advertise'])
  const route = path === '/staff/accept' || path === '/staff/accept/'
    ? <StaffAcceptInvitation />
    : path.startsWith('/admin')
      ? <AdminDashboard />
      : infoPages.has(infoPath)
        ? <PublicInfoPage page={infoPath} />
        : <PublicSite />

  return (
    <Suspense
      fallback={
        <main
          role="status"
          aria-live="polite"
          style={{
            minHeight: '55vh',
            display: 'grid',
            placeItems: 'center',
            padding: 24,
            color: '#172235',
            fontWeight: 700
          }}
        >
          Loading The Prime Media…
        </main>
      }
    >
      {route}
    </Suspense>
  )
}