import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { resolvePublicByline } from '../lib/publicIdentity.mjs'
import { safeVideoEmbedUrl } from '../lib/safeVideoEmbed.mjs'
import AdvertisingManager from './AdvertisingManager'
import RichTextEditor from '../components/RichTextEditor'
import EditorialWorkflow from './EditorialWorkflow'
import PrimeStageOverview from './PrimeStageOverview'
import PrimeTaskDesk from './PrimeTaskDesk'
import StaffPermissions from './StaffPermissions'
import AdvertisingRevenueManager from './AdvertisingRevenueManager.jsx'
import NewsletterManager from './NewsletterManager.jsx'
import PublicSiteNavigationSettings from './PublicSiteNavigationSettings.jsx'
import StaffInvitationManager from './StaffInvitationManager.jsx'
import '../styles/primeMediaDesignTokens.css'
import './AdminDashboard.css'
import './PrimeAdminDesign.css'
import PrimeMediaLibrary from './PrimeMediaLibrary.jsx'
import PrimeFeaturedPhoto from './PrimeFeaturedPhoto.jsx'
import {emptyPhoto,photoFields,httpsUrl} from './PrimeFeaturedPhoto.mjs'
import { readArticleFile, readBulkArticleArchive } from './bulkArticleImport.mjs'
import { ARTICLE_CATEGORIES, normalizeArticleRecord } from '../lib/primeCategories.mjs'
import { isAnonymousSession, isUnreadForStaff } from '../lib/privateChat.mjs'

const NewsAutomationManager = lazy(() => import('./NewsAutomationManager.jsx'))
const PrivateChatInbox = lazy(() => import('./PrivateChatInbox.jsx'))
const HistoricalImageRecovery = lazy(() => import('./HistoricalImageRecovery.jsx'))

const DEFAULT_BREAKING_ANIMATION = {
  animation_enabled: true,
  animation_style: 'pulse',
  animation_speed: 5,
  ticker_enabled: true,
  sparks_enabled: true,
  sound_enabled: false
}

const MEDIA_BUCKET = 'news-images'

const CATEGORIES = ARTICLE_CATEGORIES

const NAV_GROUPS = [
  {
    label: 'NEWSROOM',
    items: [
      ['overview', 'Overview', '▦'],
      ['articles', 'Articles', '▤'],
      ['editorial', 'Editorial review', '✓'],
      ['revisions', 'Published revisions', '↻'],
      ['assignments', 'Staff assignments', '▣'],
      ['comments', 'Comments & replies', '☷'],
      ['support', 'Private messages', '✉']
    ]
  },
  {
    label: 'AUTOMATION',
    items: [
      ['automation', 'Automated news', '↻']
    ]
  },
  {
    label: 'MEDIA & REVENUE',
    items: [
      ['media', 'Media library', '▧'],
      ['historical-images', 'Historical image recovery', '▣'],
      ['ads', 'Advertising', '▣'],
      ['revenue', 'Revenue & advertisers', '¤'],
      ['newsletter', 'Newsletter & audience', '✉']
    ]
  },
  {
    label: 'ADMINISTRATION',
    items: [
      ['users', 'Staff & users', '♙'],
      ['staff-permissions', 'Staff permissions', '▤'],
      ['settings', 'Website settings', '⚙']
    ]
  }
]

const EMPTY_ARTICLE = {
  title: '',
  slug: '',
  category: 'News',
  summary: '',
  seo_title: '',
  seo_description: '',
  body: '',
  author_name: resolvePublicByline(import.meta.env.VITE_PUBLIC_BYLINE),
  hero_image: '',
  hero_image_media_id: null,
  ...emptyPhoto,
  video_url: '',
  status: 'draft',
  featured: false,
  breaking: false,
  tags: ''
}

const slugify = value =>
  String(value || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

const dateLabel = value => {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

const bodyToText = value => {
  const text = Array.isArray(value) ? value.join('\n\n') : String(value || '')
  if (/^\s*</.test(text)) return text
  return text.split(/\n\s*\n/).filter(Boolean).map(part =>
    `<p>${part.trim().replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '<br>')}</p>`
  ).join('')
}


// Estimate article length from the rich-text HTML without changing saved content.
const countArticleWords = value => {
  const plain = String(value || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:nbsp|amp|lt|gt|quot|#\d+|#x[0-9a-f]+);/gi, ' ')
    .trim()
  return plain ? plain.split(/\s+/u).length : 0
}

// Safe plain-text preview; rich-text HTML is never rendered as executable markup.
const articlePreviewText = value => String(value || '')
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;|&#160;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>')
  .replace(/&quot;/gi, '"')
  .replace(/\s+/g, ' ')
  .trim()

// ==========================================
// PUBLISHING TREND CHART
// ==========================================

function PublishingTrendChart({ articles }) {
  const days = useMemo(() => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    return Array.from({ length: 14 }, (_, index) => {
      const date = new Date(today)
      date.setDate(today.getDate() - (13 - index))

      const nextDate = new Date(date)
      nextDate.setDate(date.getDate() + 1)

      const count = articles.filter(article => {
        if (article.status !== 'published') return false

        const publishedDate = new Date(article.published_at || article.created_at)

        return (
          !Number.isNaN(publishedDate.getTime()) &&
          publishedDate >= date &&
          publishedDate < nextDate
        )
      }).length

      return { date, count }
    })
  }, [articles])

  const chartLeft = 48
  const chartRight = 970
  const chartTop = 24
  const chartBottom = 194

  const maxCount = Math.max(1, ...days.map(day => day.count))

  const coordinates = days.map((day, index) => ({
    ...day,
    x: chartLeft + index * ((chartRight - chartLeft) / (days.length - 1)),
    y: chartBottom - (day.count / maxCount) * (chartBottom - chartTop)
  }))

  const linePath = coordinates
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`)
    .join(' ')

  const areaPath = `${linePath} L ${chartRight} ${chartBottom} L ${chartLeft} ${chartBottom} Z`

  return (
    <section className="admin-panel admin-publishing-panel">
      <div className="admin-panel-heading">
        <div>
          <h3>Publishing trend</h3>
          <p>Articles published over the last 14 days</p>
        </div>
        <span className="admin-chart-period">LAST 14 DAYS</span>
      </div>

      <div className="admin-chart-wrap">
        <svg
          className="admin-publishing-chart"
          viewBox="0 0 1000 250"
          role="img"
          aria-label="Daily number of articles published over the last 14 days"
        >
          {[0, 0.25, 0.5, 0.75, 1].map((fraction, index) => {
            const y = chartBottom - fraction * (chartBottom - chartTop)

            return (
              <g key={index}>
                <line x1={chartLeft} y1={y} x2={chartRight} y2={y} className="admin-chart-gridline" />
                <text x="30" y={y + 4} textAnchor="end" className="admin-chart-axis-label">
                  {Math.round(maxCount * fraction)}
                </text>
              </g>
            )
          })}

          <path d={areaPath} className="admin-chart-area" />
          <path d={linePath} className="admin-chart-line" />

          {coordinates.map(point => (
            <g key={point.date.toISOString()}>
              <circle cx={point.x} cy={point.y} r="4" className="admin-chart-point" />
              <text x={point.x} y="222" textAnchor="middle" className="admin-chart-date">
                {point.date.toLocaleDateString('en', { month: 'short', day: 'numeric' })}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </section>
  )
}


// ==========================================
// READERSHIP ANALYTICS - SEVEN DAY CHART
// ==========================================

function ReadershipTrendChart({ dailyViews = [] }) {
  const days = dailyViews.slice(-7)

  const chartLeft = 48
  const chartRight = 970
  const chartTop = 24
  const chartBottom = 194

  const maxCount = Math.max(1, ...days.map(day => Number(day.views) || 0))

  const coordinates = days.map((day, index) => {
    const views = Number(day.views) || 0

    return {
      ...day,
      x:
        days.length <= 1
          ? (chartLeft + chartRight) / 2
          : chartLeft + index * ((chartRight - chartLeft) / (days.length - 1)),
      y: chartBottom - (views / maxCount) * (chartBottom - chartTop)
    }
  })

  const linePath = coordinates
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`)
    .join(' ')

  const areaPath = coordinates.length
    ? `${linePath} L ${coordinates[coordinates.length - 1].x} ${chartBottom} L ${coordinates[0].x} ${chartBottom} Z`
    : ''

  return (
    <section className="admin-panel admin-publishing-panel">
      <div className="admin-panel-heading">
        <div>
          <h3>Daily readership</h3>
          <p>Article views over the last seven days</p>
        </div>
        <span className="admin-chart-period">LAST 7 DAYS</span>
      </div>

      {days.length === 0 ? (
        <div className="admin-empty">
          <strong>No readership data yet</strong>
          <p>Daily article views will appear here as readers visit your stories.</p>
        </div>
      ) : (
        <div className="admin-chart-wrap">
          <svg
            className="admin-publishing-chart"
            viewBox="0 0 1000 250"
            role="img"
            aria-label="Daily readership over the last seven days"
          >
            {[0, 0.25, 0.5, 0.75, 1].map((fraction, index) => {
              const y = chartBottom - fraction * (chartBottom - chartTop)

              return (
                <g key={index}>
                  <line x1={chartLeft} y1={y} x2={chartRight} y2={y} className="admin-chart-gridline" />
                  <text x="30" y={y + 4} textAnchor="end" className="admin-chart-axis-label">
                    {Math.round(maxCount * fraction)}
                  </text>
                </g>
              )
            })}

            <path d={areaPath} className="admin-chart-area" />
            <path d={linePath} className="admin-chart-line" />

            {coordinates.map((point, index) => (
              <g key={`${point.date}-${index}`}>
                <circle cx={point.x} cy={point.y} r="4" className="admin-chart-point" />
                <text x={point.x} y="222" textAnchor="middle" className="admin-chart-date">
                  {new Date(`${point.date}T00:00:00`).toLocaleDateString('en', {
                    month: 'short',
                    day: 'numeric'
                  })}
                </text>
              </g>
            ))}
          </svg>
        </div>
      )}
    </section>
  )
}


// ==========================================
// READERSHIP ANALYTICS - TOP 10 ARTICLES
// ==========================================

function TopArticlesPanel({ articles = [] }) {
  return (
    <section className="admin-panel admin-recent-articles">
      <div className="admin-panel-heading">
        <div>
          <h3>Most-read articles</h3>
          <p>Your ten most-read stories by total views</p>
        </div>
        <span className="admin-chart-period">TOP 10</span>
      </div>

      {articles.length === 0 ? (
        <div className="admin-empty">
          <strong>No article views yet</strong>
          <p>Your most-read articles will appear here when readers visit your stories.</p>
        </div>
      ) : (
        <div className="admin-recent-list">
          {articles.slice(0, 10).map((article, index) => (
            <div className="admin-list-row" key={article.articleId || article.id || index}>
              <span className="admin-list-number">{String(index + 1).padStart(2, '0')}</span>

              <div className="admin-list-copy">
                <b>{article.title || 'Untitled article'}</b>
                <small>
                  <span>{Number(article.views || 0).toLocaleString()} views</span>
                  <span className="admin-dot-separator">·</span>
                  <span>{Number(article.uniqueReaders || 0).toLocaleString()} unique readers</span>
                </small>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}


// ==========================================
// INDIVIDUAL ARTICLE PERFORMANCE REPORT
// ==========================================

function ArticlePerformancePanel({
  articles = [],
  loading = false,
  onRefresh,
  performanceRange = 'all',
  onRangeChange
}) {
  const [searchTerm, setSearchTerm] = useState('')

  const filteredArticles = articles.filter(article =>
    (article.article_title || '').toLowerCase().includes(searchTerm.toLowerCase())
  )

  const totalViews = filteredArticles.reduce((sum, a) => sum + Number(a.total_views || 0), 0)
  const totalArticleReaders = filteredArticles.reduce((sum, a) => sum + Number(a.unique_readers || 0), 0)
  const totalSessions = filteredArticles.reduce((sum, a) => sum + Number(a.total_sessions || 0), 0)

  const topArticle = filteredArticles.length > 0
    ? [...filteredArticles].sort((a, b) => Number(b.total_views || 0) - Number(a.total_views || 0))[0]
    : null

  const filters = [
    { label: 'Today', value: 'today' },
    { label: 'Last 7 Days', value: '7days' },
    { label: 'Last 30 Days', value: '30days' },
    { label: 'All Time', value: 'all' }
  ]

  return (
    <section className="admin-panel">
      <div className="admin-panel-heading">
        <div>
          <h3>Article Performance Reports</h3>
          <p>Detailed readership statistics for every article</p>
        </div>

        <button type="button" className="admin-button admin-light" onClick={onRefresh} disabled={loading}>
          {loading ? 'Loading...' : '↻ Refresh'}
        </button>
      </div>

      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
        gap: '16px',
        margin: '24px 0'
      }}>
        {[
          { label: 'Total article views', value: totalViews },
          { label: 'Article-level unique readers', value: totalArticleReaders },
          { label: 'Total article sessions', value: totalSessions }
        ].map(item => (
          <div key={item.label} style={{
            background: '#f8faff',
            padding: '20px',
            borderRadius: '14px',
            border: '1px solid #e2e8f0'
          }}>
            <p style={{ color: '#64748b', margin: 0 }}>{item.label}</p>
            <h2 style={{ fontSize: '28px', margin: '12px 0 0' }}>{item.value.toLocaleString()}</h2>
          </div>
        ))}
      </div>

      {topArticle && (
        <div style={{
          padding: '18px',
          marginBottom: '20px',
          borderRadius: '12px',
          background: '#f0edff',
          border: '1px solid #ded6ff'
        }}>
          <strong>🏆 Highest-performing article</strong>
          <p style={{ marginBottom: 0 }}>{topArticle.article_title}</p>
          <strong>{Number(topArticle.total_views || 0).toLocaleString()} views</strong>
        </div>
      )}

      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', margin: '20px 0' }}>
        {filters.map(filter => (
          <button
            key={filter.value}
            type="button"
            onClick={() => onRangeChange(filter.value)}
            disabled={loading}
            style={{
              padding: '10px 16px',
              borderRadius: '9px',
              border: '1px solid #e2e8f0',
              cursor: 'pointer',
              background: performanceRange === filter.value ? '#6952e8' : '#ffffff',
              color: performanceRange === filter.value ? '#ffffff' : '#475569',
              fontWeight: 600
            }}
          >
            {filter.label}
          </button>
        ))}
      </div>

      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        gap: '12px',
        flexWrap: 'wrap',
        margin: '20px 0'
      }}>
        <input
          type="search"
          placeholder="Search articles by title..."
          value={searchTerm}
          onChange={e => setSearchTerm(e.target.value)}
          style={{
            padding: '12px 15px',
            border: '1px solid #e2e8f0',
            borderRadius: '10px',
            minWidth: '250px',
            maxWidth: '400px',
            width: '100%'
          }}
        />
        <span>{filteredArticles.length} articles found</span>
      </div>

      {loading ? (
        <p>Loading article performance...</p>
      ) : filteredArticles.length === 0 ? (
        <p>No matching articles found.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr>
                <th style={{ padding: '14px' }}>Rank</th>
                <th style={{ padding: '14px' }}>Article</th>
                <th style={{ padding: '14px' }}>Views</th>
                <th style={{ padding: '14px' }}>Unique readers</th>
                <th style={{ padding: '14px' }}>Sessions</th>
                <th style={{ padding: '14px' }}>Last viewed</th>
              </tr>
            </thead>

            <tbody>
              {filteredArticles.map((article, index) => (
                <tr key={article.article_id}>
                  <td style={{ padding: '14px', fontWeight: 700 }}>{index + 1}</td>
                  <td style={{ padding: '14px' }}><strong>{article.article_title}</strong></td>
                  <td style={{ padding: '14px' }}>{Number(article.total_views || 0).toLocaleString()}</td>
                  <td style={{ padding: '14px' }}>{Number(article.unique_readers || 0).toLocaleString()}</td>
                  <td style={{ padding: '14px' }}>{Number(article.total_sessions || 0).toLocaleString()}</td>
                  <td style={{ padding: '14px' }}>
                    {article.last_viewed ? new Date(article.last_viewed).toLocaleString() : 'No views yet'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}


function StatCard({ label, value, detail, icon, tone = 'purple' }) {
  return (
    <article className={`admin-stat-card admin-stat-${tone}`}>
      <div className="admin-stat-top">
        <span>{label}</span>
        <span className="admin-stat-icon" aria-hidden="true">{icon}</span>
      </div>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </article>
  )
}


function StatusBadge({ value }) {
  return (
    <span className={`admin-status admin-status-${String(value || 'unknown').toLowerCase()}`}>
      {value || 'Unknown'}
    </span>
  )
}


function EmptyState({ title, detail }) {
  return (
    <div className="admin-empty">
      <strong>{title}</strong>
      <p>{detail}</p>
    </div>
  )
}


export default function AdminDashboard() {
  const [session, setSession] = useState(null)
  const [role, setRole] = useState(null)
  const [staffAccess, setStaffAccess] = useState(null)
  const [canManageMedia, setCanManageMedia] = useState(false)

  const [authLoading, setAuthLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)

  const [view, setView] = useState('overview')
  const [settingsTab, setSettingsTab] = useState('animation')

  const [notice, setNotice] = useState({ text: '', type: 'success' })

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const [articles, setArticles] = useState([])
  const [comments, setComments] = useState([])
  const [ads, setAds] = useState([])
  const [profiles, setProfiles] = useState([])
  const [likesCount, setLikesCount] = useState(0)
  const [media, setMedia] = useState([])

  // READERSHIP AND ARTICLE PERFORMANCE STATE
  const [analytics, setAnalytics] = useState(null)
  const [performanceRange, setPerformanceRange] = useState('all')
  const [analyticsLoading, setAnalyticsLoading] = useState(false)
  const [, setReaderEngagement] = useState(null)
  const [, setReaderEngagementLoading] = useState(false)

  const [articlePerformance, setArticlePerformance] = useState([])
  const [performanceLoading, setPerformanceLoading] = useState(false)

  const [articleForm, setArticleForm] = useState(EMPTY_ARTICLE)
  const [editingId, setEditingId] = useState(null)
  const [articleEditorOpen, setArticleEditorOpen] = useState(false)
  const [editingRevisionId, setEditingRevisionId] = useState(null)
  const [articleCapabilities, setArticleCapabilities] = useState({ edit: false, approve: false, publish: false })
  const [revisionItems, setRevisionItems] = useState([])
  const [revisionLoading, setRevisionLoading] = useState(false)
  const [revisionNotes, setRevisionNotes] = useState({})
  const [officialReplyTarget, setOfficialReplyTarget] = useState(null)
  const [officialReplyDraft, setOfficialReplyDraft] = useState('')
  const photoEditBaseline = useRef(null)
  const [detailsArticleId, setDetailsArticleId] = useState(null)
  const [showArticlePreview, setShowArticlePreview] = useState(false)

  const [articleSearch, setArticleSearch] = useState('')
  const [articleStatusFilter, setArticleStatusFilter] = useState('all')
  const [articleCategoryFilter, setArticleCategoryFilter] = useState('all')
  const [articleContentFilter, setArticleContentFilter] = useState('all')
  const [articleSort, setArticleSort] = useState('newest')
  const [articlePage, setArticlePage] = useState(1)
  const [articlesPerPage, setArticlesPerPage] = useState(20)
  const [commentSearch, setCommentSearch] = useState('')
  const [commentFilter, setCommentFilter] = useState('pending')

  const [staffEmail, setStaffEmail] = useState('')
  const [staffInviteName, setStaffInviteName] = useState('')
  const [staffNameEditor, setStaffNameEditor] = useState(null)
  const [staffNameDraft, setStaffNameDraft] = useState('')
  const [staffRole, setStaffRole] = useState('writer')
  // Step 12H: Statuses loaded through the administrator-only Edge Function.
  const [staffStatusChanges, setStaffStatusChanges] = useState({})
  const [staffStatusesLoaded, setStaffStatusesLoaded] = useState(false)
  const [staffStatusesLoading, setStaffStatusesLoading] = useState(false)
  const [staffStatusesError, setStaffStatusesError] = useState('')

  const [mediaSearch, setMediaSearch] = useState('')
  const [notificationOpen, setNotificationOpen] = useState(false)
  const [chatUnreadCount, setChatUnreadCount] = useState(0)
  const [globalSearch, setGlobalSearch] = useState('')
  const globalSearchRef = useRef(null)
  const [imagePreview, setImagePreview] = useState('')
  const [showArticleMediaPicker, setShowArticleMediaPicker] = useState(false)
  const [bulkImportBusy, setBulkImportBusy] = useState(false)
  const [singleImportBusy, setSingleImportBusy] = useState(false)

  // Part 43 — Global Breaking News animation preferences.
  const [breakingAnimation, setBreakingAnimation] = useState(DEFAULT_BREAKING_ANIMATION)
  const [breakingAnimationLoading, setBreakingAnimationLoading] = useState(false)
  const [breakingAnimationSaving, setBreakingAnimationSaving] = useState(false)
  const [breakingAnimationMessage, setBreakingAnimationMessage] = useState('')
  const [breakingAnimationDirty, setBreakingAnimationDirty] = useState(false)

  const isAdmin = role === 'admin'
  const canManageStaffPermissions = isAdmin || (role === 'subadmin' && staffAccess?.can_manage_staff_permissions === true)
  const canViewAllTasks = isAdmin || (role === 'subadmin' && staffAccess?.can_view_all_tasks === true)
  const canReviewArticles = isAdmin || staffAccess?.can_review_articles === true
  const canEditArticles = isAdmin || articleCapabilities.edit === true
  const canApproveArticleRevisions = isAdmin || articleCapabilities.approve === true
  const canPublishArticles = isAdmin || articleCapabilities.publish === true
  const mediaPermission = isAdmin || canManageMedia


  const notify = useCallback(
    (text, type = 'success') => setNotice({ text, type }),
    []
  )


  // PART 17: Keyboard-accessible newsroom search and notification dismissal.
  useEffect(() => {
    if (!session || !role) return undefined

    const onNewsroomKeydown = event => {
      const isSearchShortcut = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k'
      if (isSearchShortcut) {
        event.preventDefault()
        setNotificationOpen(false)
        globalSearchRef.current?.focus()
        globalSearchRef.current?.select()
      } else if (event.key === 'Escape') {
        setGlobalSearch('')
        setNotificationOpen(false)
        if (document.activeElement === globalSearchRef.current) {
          globalSearchRef.current?.blur()
        }
      }
    }

    window.addEventListener('keydown', onNewsroomKeydown)
    return () => window.removeEventListener('keydown', onNewsroomKeydown)
  }, [session, role])

  // AUTHENTICATION
  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false)
      notify('Supabase client is missing. Check src/supabaseClient.js.', 'error')
      return undefined
    }

    let mounted = true

    supabase.auth.getSession()
      .then(({ data, error }) => {
        if (error) throw error
        if (mounted) setSession(data?.session || null)
      })
      .catch(error => mounted && notify(error.message, 'error'))
      .finally(() => mounted && setAuthLoading(false))

    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)

      if (!nextSession) {
        setRole(null)
        setArticles([])
        setComments([])
        setAds([])
        setProfiles([])
        setStaffStatusChanges({})
        setStaffStatusesLoaded(false)
        setStaffStatusesError('')
        setLikesCount(0)
      }
    })

    return () => {
      mounted = false
      data?.subscription?.unsubscribe()
    }
  }, [notify])


  // VERIFY USER ROLE
  useEffect(() => {
    let mounted = true
    // Fail closed while a changed session is being re-verified.
    setRole(null)

    async function verifyRole() {
      if (!session?.user?.id) {
        setRole(null)
        return
      }

      // Anonymous reader sessions are used by the public private-chat widget.
      // They must never inherit newsroom access from a default/missing profile.
      if (isAnonymousSession(session)) {
        if (mounted) setRole('reader')
        return
      }

      const { data, error } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', session.user.id)
        .maybeSingle()

      if (!mounted) return

      if (error) {
        setRole('unauthorized')
        notify(`Could not verify newsroom access: ${error.message}`, 'error')
      } else if (!data?.role || !['admin', 'subadmin', 'editor', 'writer'].includes(data.role)) {
        setRole('unauthorized')
      } else {
        setRole(data.role)
      }
    }

    verifyRole()

    return () => {
      mounted = false
    }
  }, [session, notify])

  // Media access is resolved by the same server-side permission function
  // enforced by the image Edge Functions, database and Storage RLS policies.
  useEffect(() => {
    let active = true
    setCanManageMedia(role === 'admin')
    if (!session?.user?.id || role === 'admin' || !['subadmin', 'editor', 'writer'].includes(role)) {
      return () => { active = false }
    }
    supabase.rpc('prime_media_can_manage_images').then(({ data, error }) => {
      if (!active) return
      setCanManageMedia(!error && data === true)
    }).catch(() => { if (active) setCanManageMedia(false) })
    return () => { active = false }
  }, [session?.user?.id, role])

  // Delegated capabilities are loaded from the database, never inferred from the role name.
  useEffect(() => {
    let active = true
    setStaffAccess(null)
    if (!session?.user?.id || role === 'admin' || !['subadmin', 'editor', 'writer'].includes(role)) return () => { active = false }
    supabase.rpc('prime_newsroom_my_access').then(({ data, error }) => {
      if (!active) return
      if (error) {
        setStaffAccess(null)
        return
      }
      setStaffAccess(data || null)
    }).catch(() => { if (active) setStaffAccess(null) })
    return () => { active = false }
  }, [session, role])

  // Article capabilities are resolved by the database permission function.
  // A role label alone never grants editing, approval or publication rights.
  useEffect(() => {
    let active = true
    setArticleCapabilities({ edit: false, approve: false, publish: false })
    if (!session?.user?.id || !role || role === 'reader' || role === 'unauthorized') return () => { active = false }
    if (role === 'admin') {
      setArticleCapabilities({ edit: true, approve: true, publish: true })
      return () => { active = false }
    }
    Promise.all(['edit_articles', 'approve_articles', 'publish_articles'].map(permission =>
      supabase.rpc('newsroom_has_permission', { p_permission: permission })
    )).then(results => {
      if (!active) return
      setArticleCapabilities({
        edit: !results[0].error && results[0].data === true,
        approve: !results[1].error && results[1].data === true,
        publish: !results[2].error && results[2].data === true
      })
    }).catch(() => { if (active) setArticleCapabilities({ edit: false, approve: false, publish: false }) })
    return () => { active = false }
  }, [session?.user?.id, role])


  // Private reader-chat unread count. Only authorised newsroom staff subscribe.
  useEffect(() => {
    if (!session?.user?.id || !['admin', 'editor'].includes(role)) {
      setChatUnreadCount(0)
      return undefined
    }

    let active = true
    const refreshUnread = async () => {
      const { data, error } = await supabase
        .from('newsroom_chat_conversations')
        .select('last_message_at,last_message_role,last_read_at_staff')
        .limit(500)
      if (error) {
        // The feature migration may not have been applied yet. Keep the rest of
        // the dashboard usable and let the inbox show its actionable setup error.
        console.warn('Private chat unread count unavailable:', error.message)
        return
      }
      if (active) setChatUnreadCount((data || []).filter(isUnreadForStaff).length)
    }

    refreshUnread()
    const channel = supabase
      .channel('admin-private-chat-unread-count')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'newsroom_chat_conversations' }, refreshUnread)
      .subscribe()

    return () => {
      active = false
      supabase.removeChannel(channel)
    }
  }, [session?.user?.id, role])

  // Part 43 — Load settings when the Administrator opens Settings.
  useEffect(() => {
    if (role !== 'admin' || view !== 'settings') return
    if (!session?.user?.id) return
    let active = true
    const load = async () => {
      setBreakingAnimationLoading(true)
      setBreakingAnimationMessage('')
      try {
        const { data, error } = await supabase
          .from('newsroom_breaking_animation_settings')
          .select('animation_enabled,animation_style,animation_speed,ticker_enabled,sparks_enabled,sound_enabled')
          .eq('id', 1)
          .maybeSingle()
        if (!active) return
        if (error || !data) {
          setBreakingAnimationMessage(`Could not load animation settings: ${error?.message || 'Settings row not found'}`)
        } else {
          setBreakingAnimation(data)
          setBreakingAnimationDirty(false)
        }
      } catch (error) {
        if (active) setBreakingAnimationMessage(`Could not load animation settings: ${error.message}`)
      } finally {
        if (active) setBreakingAnimationLoading(false)
      }
    }
    load()
    return () => { active = false }
  }, [session?.user?.id, role, view])

  function updateBreakingAnimation(field, value) {
    setBreakingAnimation(previous => ({ ...previous, [field]: value }))
    setBreakingAnimationDirty(true)
    setBreakingAnimationMessage('')
  }

  async function saveBreakingAnimation(event) {
    event.preventDefault()
    if (role !== 'admin' || !session?.user?.id) return
    setBreakingAnimationSaving(true)
    setBreakingAnimationMessage('')
    try {
      const payload = {
        animation_enabled: Boolean(breakingAnimation.animation_enabled),
        animation_style: breakingAnimation.animation_style,
        animation_speed: Number(breakingAnimation.animation_speed),
        ticker_enabled: Boolean(breakingAnimation.ticker_enabled),
        sparks_enabled: Boolean(breakingAnimation.sparks_enabled),
        sound_enabled: Boolean(breakingAnimation.sound_enabled)
      }
      const { data, error } = await supabase
        .from('newsroom_breaking_animation_settings')
        .update(payload)
        .eq('id', 1)
        .select('animation_enabled,animation_style,animation_speed,ticker_enabled,sparks_enabled,sound_enabled')
        .single()
      if (error) throw error
      if (!data) throw new Error('No settings were saved. Check Administrator permissions.')
      setBreakingAnimation(data)
      setBreakingAnimationDirty(false)
      setBreakingAnimationMessage('Breaking News animation settings saved successfully.')
    } catch (error) {
      setBreakingAnimationMessage(`Save failed: ${error.message}`)
    } finally {
      setBreakingAnimationSaving(false)
    }
  }

  // LOGIN
  async function login(event) {
    event.preventDefault()
    setBusy(true)

    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password
      })

      if (error) throw error

      setPassword('')
      notify('Signed in. Checking newsroom permissions.')
    } catch (error) {
      notify(error.message || 'Sign-in failed.', 'error')
    } finally {
      setBusy(false)
    }
  }


  // LOGOUT
  async function logout() {
    setBusy(true)

    try {
      const { error } = await supabase.auth.signOut()
      if (error) throw error

      setSession(null)
      setRole(null)
      notify('You have signed out.')
    } catch (error) {
      notify(error.message || 'Sign-out failed.', 'error')
    } finally {
      setBusy(false)
    }
  }


  // DATABASE LOADERS
  const loadArticles = useCallback(async () => {
    const { data, error } = await supabase
      .from('articles')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) throw error
    setArticles((data || []).map(normalizeArticleRecord))
  }, [])


  const loadComments = useCallback(async () => {
    const { data, error } = await supabase
      .from('article_comments')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) throw error
    setComments(data || [])
  }, [])

  const loadArticleRevisions = useCallback(async () => {
    setRevisionLoading(true)
    try {
      const { data, error } = await supabase.rpc('prime_media_list_article_revisions', { p_status: 'submitted' })
      if (error) throw error
      setRevisionItems(Array.isArray(data) ? data : [])
    } finally {
      setRevisionLoading(false)
    }
  }, [])

  useEffect(() => {
    if (view !== 'revisions' || !canReviewArticles) return
    loadArticleRevisions().catch(error => notify(`Could not load published revisions: ${error.message}`, 'error'))
  }, [view, canReviewArticles, loadArticleRevisions, notify])


  const loadAds = useCallback(async () => {
    const { data, error } = await supabase
      .from('ads')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) throw error
    setAds(data || [])
  }, [])


  const loadProfiles = useCallback(async () => {
    setStaffStatusesLoading(true)
    setStaffStatusesLoaded(false)
    setStaffStatusesError('')
    try {
      const { data, error } = await supabase.functions.invoke('admin-manage-staff', {
        body: { action: 'list_statuses' }
      })
      if (error) {
        let message = error.message || 'Staff directory request failed.'
        try {
          const details = await error.context?.clone?.().json()
          if (details?.error) message = details.error
        } catch { /* Preserve the original error. */ }
        throw new Error(message)
      }
      if (!data?.ok || !Array.isArray(data.staff) || !Array.isArray(data.statuses)) {
        throw new Error(data?.error || 'Invalid staff directory response.')
      }
      const next = {}
      for (const item of data.statuses) {
        if (!item?.user_id || !['active', 'paused', 'banned'].includes(item.status)) {
          throw new Error('Invalid staff status entry returned by the server.')
        }
        next[item.user_id] = item.status
      }
      setProfiles(data.staff)
      setStaffStatusChanges(next)
      setStaffStatusesLoaded(true)
    } catch (error) {
      setStaffStatusesLoaded(false)
      setStaffStatusChanges({})
      setStaffStatusesError(error.message || 'Unable to retrieve staff directory.')
      throw error
    } finally {
      setStaffStatusesLoading(false)
    }
  }, [])

  const loadStaffStatuses = loadProfiles

  const loadLikes = useCallback(async () => {
    const { count, error } = await supabase
      .from('article_likes')
      .select('id', { count: 'exact', head: true })

    if (error) throw error
    setLikesCount(count || 0)
  }, [])


  // LOAD READERSHIP ANALYTICS
  const loadAnalytics = useCallback(async () => {
    setAnalyticsLoading(true)

    try {
      const { data, error } = await supabase.rpc('get_newsroom_analytics')

      if (error) {
        console.error('ANALYTICS ERROR:', error)
        throw error
      }

      setAnalytics(data)
    } catch (error) {
      console.error('READERSHIP ERROR:', error)
      notify(`Analytics error: ${error.message}`, 'error')
    } finally {
      setAnalyticsLoading(false)
    }
  }, [notify])


  // LOAD RETURNING READER ANALYTICS
  const loadReaderEngagement = useCallback(async () => {
    setReaderEngagementLoading(true)

    try {
      const { data, error } = await supabase.rpc('get_reader_engagement_analytics')
      if (error) throw error

      setReaderEngagement(data || {})
    } catch (error) {
      console.error('READER ENGAGEMENT ERROR:', error)
      notify(`Reader engagement error: ${error.message}`, 'error')
    } finally {
      setReaderEngagementLoading(false)
    }
  }, [notify])


  // LOAD INDIVIDUAL ARTICLE PERFORMANCE
  const loadArticlePerformance = useCallback(async (range = 'all') => {
    setPerformanceLoading(true)

    try {
      const today = new Date()

      const formatDate = date => {
        const year = date.getFullYear()
        const month = String(date.getMonth() + 1).padStart(2, '0')
        const day = String(date.getDate()).padStart(2, '0')
        return `${year}-${month}-${day}`
      }

      let startDate = null
      let endDate = null

      if (range === 'today') {
        startDate = formatDate(today)
        endDate = formatDate(today)
      } else if (range === '7days') {
        const start = new Date(today)
        start.setDate(start.getDate() - 6)
        startDate = formatDate(start)
        endDate = formatDate(today)
      } else if (range === '30days') {
        const start = new Date(today)
        start.setDate(start.getDate() - 29)
        startDate = formatDate(start)
        endDate = formatDate(today)
      }

      const { data, error } = await supabase.rpc('get_article_performance', {
        p_start_date: startDate,
        p_end_date: endDate
      })

      if (error) throw error

      setArticlePerformance(data || [])
    } catch (error) {
      console.error('ARTICLE PERFORMANCE ERROR:', error)
      notify(`Article performance error: ${error.message}`, 'error')
    } finally {
      setPerformanceLoading(false)
    }
  }, [notify])


  const loadMedia = useCallback(async () => {
    const { data, error } = await supabase
      .storage
      .from(MEDIA_BUCKET)
      .list('', {
        limit: 100,
        sortBy: { column: 'created_at', order: 'desc' }
      })

    if (error) throw error
    setMedia((data || []).filter(file => file.name && file.id))
  }, [])


  const refreshAll = useCallback(async () => {
    if (!session) return

    setLoading(true)

    const tasks = [
      ['articles', loadArticles]
    ]

    // Comment moderation, advertising and reader records follow the live
    // Supabase administrator-only row-level security boundary.
    if (isAdmin) {
      tasks.push(['comments', loadComments])
      tasks.push(['staff profiles', loadProfiles])
      tasks.push(['ads', loadAds])
      tasks.push(['likes', loadLikes])
      tasks.push(['readership analytics', loadAnalytics])
      tasks.push(['reader engagement', loadReaderEngagement])
      tasks.push(['article performance', () => loadArticlePerformance('all')])
    }

    const results = await Promise.allSettled(tasks.map(([, task]) => task()))

    const failures = results
      .map((result, index) =>
        result.status === 'rejected'
          ? `${tasks[index][0]}: ${result.reason?.message || 'request failed'}`
          : null
      )
      .filter(Boolean)

    notify(
      failures.length
        ? `Some data could not load. ${failures.join(' | ')}`
        : 'Dashboard data refreshed.',
      failures.length ? 'error' : 'success'
    )

    setLoading(false)
  }, [
    session,
    isAdmin,
    loadArticles,
    loadComments,
    loadAds,
    loadLikes,
    loadProfiles,
    loadAnalytics,
    loadArticlePerformance,
    loadReaderEngagement,
    notify
  ])


  useEffect(() => {
    if (session && role) {
      refreshAll()
    }
  }, [session, role, refreshAll])


  // Keep Articles current when returning from Automated News or Editorial Review.
  // The editor itself is excluded so opening a draft does not overwrite its form.
  useEffect(() => {
    if (!session || view !== 'articles' || articleEditorOpen) return undefined
    let active = true
    loadArticles().catch(error => {
      if (active) notify(`Could not refresh the article list: ${error?.message || 'Unknown error'}`, 'error')
    })
    return () => { active = false }
  }, [session, view, articleEditorOpen, loadArticles, notify])


  // Refresh when the Administrator opens Staff & Users (also after page reload).
  useEffect(() => {
    if (!session?.user?.id || role !== 'admin' || view !== 'users') return
    loadStaffStatuses().catch(error =>
      notify(`Staff statuses unavailable: ${error.message}`, 'error')
    )
  }, [session?.user?.id, role, view, loadStaffStatuses, notify])

  useEffect(() => {
    if (session && view === 'media' && mediaPermission) {
      loadMedia().catch(error => notify(error.message, 'error'))
    }
  }, [session, view, mediaPermission, loadMedia, notify])


  // DERIVED STATISTICS
  const pending = useMemo(() => comments.filter(c => c.status === 'pending'), [comments])
  const approved = useMemo(() => comments.filter(c => c.status === 'approved'), [comments])
  const rejected = useMemo(() => comments.filter(c => c.status === 'rejected'), [comments])
  const replies = useMemo(() => comments.filter(c => c.parent_id != null), [comments])
  const published = useMemo(() => articles.filter(a => a.status === 'published'), [articles])
  // Keep dashboard workflow counts tied to the real article states in Supabase.
  const drafts = useMemo(() => articles.filter(a => a.status === 'draft'), [articles])
  const articlesInReview = useMemo(
    () => articles.filter(a => a.status === 'pending_review'),
    [articles]
  )
  const articlesReadyToPublish = useMemo(
    () => articles.filter(a => ['approved', 'scheduled'].includes(a.status)),
    [articles]
  )
  const scheduledArticles = useMemo(
    () => articles.filter(a => a.status === 'scheduled'),
    [articles]
  )


  // Recent newsroom records, derived from existing data (not an audit trail).
  const recentNewsroomActivity = useMemo(() => {
    const entries = [
      ...articles.flatMap(article => {
        const items = []
        if (article.created_at) items.push({
          key: `article-created-${article.id}`,
          time: article.created_at,
          kind: 'article',
          title: article.title || 'Untitled article',
          description: 'Article created',
          status: article.status,
          articleId: article.id
        })
        if (article.status === 'published' && article.published_at) items.push({
          key: `article-published-${article.id}`,
          time: article.published_at,
          kind: 'article',
          title: article.title || 'Untitled article',
          description: 'Article published',
          status: article.status,
          articleId: article.id
        })
        return items
      }),
      ...comments.filter(comment => comment.created_at).map(comment => ({
        key: `comment-${comment.id}`,
        time: comment.created_at,
        kind: 'comment',
        title: comment.author_name || 'Anonymous reader',
        description: `Comment received · ${comment.status || 'unknown status'}`,
        status: comment.status
      }))
    ]
    return entries.filter(item => Number.isFinite(new Date(item.time).getTime()))
      .sort((a, b) => new Date(b.time) - new Date(a.time))
      .slice(0, 8)
  }, [articles, comments])

  function openActivityItem(item) {
    if (item.kind === 'comment') {
      setCommentFilter('all')
      setCommentSearch('')
      setView('comments')
      return
    }
    setArticleSearch('')
    setArticleStatusFilter('all')
    setArticleCategoryFilter('all')
    setArticleSort('newest')
    setArticlePage(1)
    setView('articles')
  }

  // CONTENT READINESS — advisory only; no writes or changes to publishing rules.
  const draftReadiness = useMemo(() => {
    const stripHtml = value => String(value || '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&(?:nbsp|amp|lt|gt|quot|#\d+);/gi, ' ')
      .trim()

    return articles
      .filter(article => article.status === 'draft')
      .map(article => {
        const missing = []
        if (!String(article.title || '').trim()) missing.push('headline')
        if (!String(article.slug || '').trim()) missing.push('URL slug')
        if (!String(article.summary || '').trim()) missing.push('summary')
        if (!stripHtml(article.body)) missing.push('article body')
        if (!String(article.hero_image || '').trim()) missing.push('hero image')
        return { article, missing }
      })
      .sort((a, b) => b.missing.length - a.missing.length ||
        new Date(b.article.created_at || 0) - new Date(a.article.created_at || 0))
  }, [articles])

  const draftsNeedingAttention = draftReadiness.filter(item => item.missing.length > 0)

  // PART 25: Read-only duplicate checks across records already loaded.
  // A possible duplicate is not automatically removed or changed.
  const duplicateArticleGroups = useMemo(() => {
    const byKey = new Map()
    for (const article of articles) {
      for (const [kind, value] of [
        ['URL slug', String(article.slug || '').trim().toLowerCase()],
        ['Headline', String(article.title || '').trim().replace(/\s+/g, ' ').toLowerCase()]
      ]) {
        if (!value) continue
        const key = `${kind}:${value}`
        if (!byKey.has(key)) byKey.set(key, { kind, value, articles: [] })
        byKey.get(key).articles.push(article)
      }
    }
    return [...byKey.values()]
      .filter(group => group.articles.length > 1)
      .sort((a, b) => b.articles.length - a.articles.length || a.kind.localeCompare(b.kind))
  }, [articles])

  function inspectDuplicateArticles(group) {
    setArticleSearch(group.value)
    setArticleStatusFilter('all')
    setArticleCategoryFilter('all')
    setArticlePage(1)
    setView('articles')
  }

  // PART 21: Read-only published-article content checks, no network requests.
  const publicationQualityAlerts = useMemo(() => articles
    .filter(article => article.status === 'published')
    .map(article => {
      const missing = []
      if (!String(article.slug || '').trim()) missing.push('URL slug')
      if (!String(article.summary || '').trim()) missing.push('summary')
      if (!String(article.hero_image || '').trim()) missing.push('hero image')
      if (!String(article.body || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').trim()) missing.push('body')
      return { article, missing }
    })
    .filter(item => item.missing.length > 0)
    .sort((a, b) => b.missing.length - a.missing.length), [articles])

  function openPublicationQualityDetails(article) {
    setArticleSearch(article.title || '')
    setArticleStatusFilter('published')
    setArticleCategoryFilter('all')
    setArticlePage(1)
    setDetailsArticleId(article.id)
    setView('articles')
  }

  // PART 22: Export a read-only report for every published article needing attention.
  // Export does not change published content or editorial approvals.
  function exportPublicationQualityReport() {
    if (!publicationQualityAlerts.length) {
      notify('No published article quality issues to export.')
      return
    }

    const escapeCell = value => {
      const raw = String(value ?? '')
      // Prevent spreadsheet applications interpreting article text as formulas.
      const safe = /^[\s]*[=+@-]/.test(raw) ? `'${raw}` : raw
      return `"${safe.replaceAll('"', '""')}"`
    }
    const rows = [
      ['Headline', 'Slug', 'Category', 'Author', 'Missing fields', 'Published at'],
      ...publicationQualityAlerts.map(({ article, missing }) => [
        article.title, article.slug, article.category, article.author_name,
        missing.join('; '), article.published_at
      ])
    ]
    const csv = rows.map(row => row.map(escapeCell).join(',')).join('\r\n')
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `published-quality-report-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
    notify(`Exported ${publicationQualityAlerts.length} published article quality records.`)
  }

  // PART 20: Editorial queue snapshot is derived from article statuses already loaded.
  // No status names are assumed: everything other than draft/published is shown.
  const editorialQueueSnapshot = useMemo(() => articles
    .filter(article => article.status && !['draft', 'published'].includes(String(article.status).toLowerCase()))
    .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)), [articles])

  // PART 19: Draft follow-up based on the draft's creation date.
  // This is an advisory list, not a scheduled job or an editorial audit log.
  const olderDrafts = useMemo(() => {
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000
    return articles
      .filter(article => {
        if (article.status !== 'draft' || !article.created_at) return false
        const created = new Date(article.created_at).getTime()
        return Number.isFinite(created) && created < cutoff
      })
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
  }, [articles])

  // PART 18: Category distribution summary, derived from existing article records.
  const categoryDistribution = useMemo(() => {
    const counts = new Map()
    for (const article of articles) {
      const category = String(article.category || 'Uncategorised').trim() || 'Uncategorised'
      counts.set(category, (counts.get(category) || 0) + 1)
    }
    return [...counts.entries()]
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category))
  }, [articles])

  // ARTICLE SEARCH AND FILTERS (CLIENT-SIDE; NO DATABASE CHANGES)
  const filteredArticles = useMemo(() => {
    const q = articleSearch.trim().toLowerCase()

    const matching = articles.filter(article => {
      const matchesSearch = !q ||
        [article.title, article.category, article.author_name, article.status, article.slug]
          .some(value => String(value || '').toLowerCase().includes(q))
      const matchesStatus = articleStatusFilter === 'all' || article.status === articleStatusFilter
      const matchesCategory = articleCategoryFilter === 'all' || article.category === articleCategoryFilter
      // Content checks are read-only and use the loaded article fields.
      const hasText = value => String(value || '').replace(/<[^>]*>/g, ' ').replace(/&(?:nbsp|amp|lt|gt|quot|#\d+);/gi, ' ').trim().length > 0
      const contentChecks = {
        'missing-image': !String(article.hero_image || '').trim(),
        'missing-summary': !hasText(article.summary),
        'missing-body': !hasText(Array.isArray(article.body) ? article.body.join(' ') : article.body),
        'missing-slug': !String(article.slug || '').trim()
      }
      const matchesContent = articleContentFilter === 'all' || Boolean(contentChecks[articleContentFilter])
      return matchesSearch && matchesStatus && matchesCategory && matchesContent
    })

    return matching.sort((a, b) => {
      if (articleSort === 'recently-updated') return new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0)
      if (articleSort === 'longest') return countArticleWords(b.body) - countArticleWords(a.body)
      if (articleSort === 'shortest') return countArticleWords(a.body) - countArticleWords(b.body)
      if (articleSort === 'title') return String(a.title || '').localeCompare(String(b.title || ''))
      if (articleSort === 'oldest') return new Date(a.created_at || 0) - new Date(b.created_at || 0)
      if (articleSort === 'recently-published') {
        return new Date(b.published_at || 0) - new Date(a.published_at || 0)
      }
      return new Date(b.created_at || 0) - new Date(a.created_at || 0)
    })
  }, [articles, articleSearch, articleStatusFilter, articleCategoryFilter, articleContentFilter, articleSort])

  // Export only the articles visible under the current filters. The export is
  // admin-only because article metadata may include unpublished story details.
  function exportArticlesCsv() {
    if (!isAdmin) return notify('Administrator permission required to export article records.', 'error')
    if (!filteredArticles.length) return notify('No articles match the current filters.', 'error')

    const headers = ['Title', 'Slug', 'Category', 'Status', 'Author', 'Created', 'Last Modified', 'Published', 'Featured', 'Breaking']
    const escapeCsv = value => {
      const raw = String(value ?? '')
      // Prevent spreadsheet formula execution when opening exported CSV files.
      const safe = /^[\s]*[=+@-]/.test(raw) ? `'${raw}` : raw
      return `"${safe.replaceAll('"', '""')}"`
    }
    const rows = filteredArticles.map(article => [
      article.title, article.slug, article.category, article.status,
      article.author_name, article.created_at, article.updated_at || article.created_at, article.published_at,
      article.featured ? 'Yes' : 'No', article.breaking ? 'Yes' : 'No'
    ])
    const csv = [headers, ...rows].map(row => row.map(escapeCsv).join(',')).join('\r\n')
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `newsroom-articles-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
    notify(`Exported ${filteredArticles.length} article records.`)
  }


  // PART 27: Copy a compact article handoff summary without changing any records.
  async function copyArticleSummary(article) {
    const summary = [
      `Headline: ${article.title || 'Untitled article'}`,
      `Category: ${article.category || 'Uncategorised'}`,
      `Status: ${article.status || 'Unknown'}`,
      `Slug: ${article.slug || 'Not set'}`,
      `Author: ${article.author_name || 'Not set'}`,
      `Summary: ${article.summary || 'Not provided'}`
    ].join('\n')

    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard access is unavailable in this browser.')
      }
      await navigator.clipboard.writeText(summary)
      notify(`Copied details for “${article.title || 'Untitled article'}”.`)
    } catch (error) {
      notify(`Could not copy article details: ${error.message}`, 'error')
    }
  }

  // Article pagination is client-side and does not change CSV exports or database records.
  const articlePageCount = Math.max(1, Math.ceil(filteredArticles.length / articlesPerPage))
  const currentArticlePage = Math.min(articlePage, articlePageCount)
  const visibleArticles = filteredArticles.slice(
    (currentArticlePage - 1) * articlesPerPage,
    currentArticlePage * articlesPerPage
  )

  // COMMENT SEARCH AND FILTER
  const filteredComments = useMemo(() => {
    const q = commentSearch.trim().toLowerCase()

    return comments.filter(c => {
      const isReply = c.parent_id != null

      const statusMatch =
        commentFilter === 'all' ||
        (commentFilter === 'replies' ? isReply : c.status === commentFilter)

      const article = articles.find(a => String(a.id) === String(c.article_id))

      const textMatch =
        !q ||
        [c.author_name, c.comment, article?.title].some(v =>
          String(v || '').toLowerCase().includes(q)
        )

      return statusMatch && textMatch
    })
  }, [comments, articles, commentFilter, commentSearch])


  // MEDIA SEARCH
  const filteredMedia = useMemo(
    () => media.filter(file => file.name.toLowerCase().includes(mediaSearch.toLowerCase())),
    [media, mediaSearch]
  )


  // WEEKLY PUBLISHING STATISTICS
  const publishedThisWeek = useMemo(() => {
    const now = new Date()
    const weekStart = new Date(now)
    const daysSinceMonday = (weekStart.getDay() + 6) % 7

    weekStart.setDate(weekStart.getDate() - daysSinceMonday)
    weekStart.setHours(0, 0, 0, 0)

    return published.filter(article => {
      const date = new Date(article.published_at || article.created_at)
      return !Number.isNaN(date.getTime()) && date >= weekStart && date <= now
    }).length
  }, [published])


  // READERSHIP ANALYTICS - DISPLAY DATA
  const analyticsData = analytics || {}

  const totalArticleViews = Number(analyticsData.totalViews || 0)
  const lifetimeUniqueReaders = Number(analyticsData.uniqueReaders || 0)
  const todaysReadership = Number(analyticsData.todayViews || 0)
  const sevenDayReadership = Number(analyticsData.last7DaysViews || 0)
  const thirtyDayReadership = Number(analyticsData.last30DaysViews || 0)

  const dailyViewsForChart = (
    Array.isArray(analyticsData.dailyViews) ? analyticsData.dailyViews : []
  ).map((item, index) => ({
    date: item.date || item.day || item.view_date || item.viewed_date || item.period || '',
    views: Number(item.views ?? item.count ?? item.totalViews ?? item.total_views ?? 0),
    id: index
  }))

  const mostReadArticles = Array.isArray(analyticsData.topArticles)
    ? analyticsData.topArticles.slice(0, 10)
    : []


  // HELPER FUNCTIONS
  function getArticleTitle(id) {
    return articles.find(a => String(a.id) === String(id))?.title || `Article ${id}`
  }


  function getParentComment(id) {
    return comments.find(c => String(c.id) === String(id))
  }


  // GLOBAL SEARCH
  const globalResults = useMemo(() => {
    const query = globalSearch.trim().toLowerCase()

    if (!query) return []

    const articleHits = articles
      .filter(article =>
        [article.title, article.category, article.author_name, article.slug, article.tags].some(value =>
          String(value || '').toLowerCase().includes(query)
        )
      )
      .slice(0, 4)
      .map(article => ({
        type: 'article',
        id: article.id,
        title: article.title,
        detail: `Article · ${article.category || 'Uncategorised'}`
      }))

    const commentHits = comments
      .filter(comment => {
        const articleTitle = getArticleTitle(comment.article_id)

        return [comment.author_name, comment.comment, articleTitle].some(value =>
          String(value || '').toLowerCase().includes(query)
        )
      })
      .slice(0, 3)
      .map(comment => ({
        type: 'comment',
        id: comment.id,
        title: comment.comment,
        detail: `Comment · ${comment.author_name || 'Anonymous reader'}`
      }))

    const staffHits = isAdmin
      ? profiles
          .filter(profile =>
            [profile.email, profile.role].some(value =>
              String(value || '').toLowerCase().includes(query)
            )
          )
          .slice(0, 2)
          .map(profile => ({
            type: 'staff',
            id: profile.id,
            title: profile.email || profile.id,
            detail: `Staff · ${profile.role || 'writer'}`
          }))
      : []

    return [...articleHits, ...commentHits, ...staffHits].slice(0, 7)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [globalSearch, articles, comments, profiles, isAdmin])


  function openGlobalResult(result) {
    if (result.type === 'article') {
      const article = articles.find(item => String(item.id) === String(result.id))

      if (article) {
        if (article.status === 'draft') {
          editArticle(article)
        } else {
          setView(canReviewArticles ? 'editorial' : 'articles')
        }
      } else {
        setView('articles')
      }
    } else if (result.type === 'comment') {
      setCommentSearch(globalSearch)
      setCommentFilter('all')
      setView('comments')
    } else if (result.type === 'staff') {
      setView('users')
    }

    setGlobalSearch('')
  }


  // ARTICLE FORM RESET
  function resetArticleForm() {
    setShowArticlePreview(false)
    setArticleForm(EMPTY_ARTICLE)
    setEditingId(null)
    setEditingRevisionId(null)
    photoEditBaseline.current = null
    setImagePreview('')
    setDetailsArticleId(null)
  }

  function openNewArticle() {
    resetArticleForm()
    setArticleEditorOpen(true)
    setView('articles')
  }

  function closeArticleEditor() {
    resetArticleForm()
    setArticleEditorOpen(false)
  }


  // EDIT ARTICLE
  function editArticle(item) {
    setShowArticlePreview(false)
    const normalizedStatus = String(item?.status || '').trim().toLowerCase()
    if (!item?.id || normalizedStatus !== 'draft') {
      notify('Only unpublished draft articles can be edited here. Use Editorial Review for approval and publishing actions.', 'error')
      setView('editorial')
      return
    }

    const normalizedItem = normalizeArticleRecord({ ...item, status: normalizedStatus })
    setArticles(current => [
      normalizedItem,
      ...current.filter(row => String(row.id) !== String(normalizedItem.id))
    ])
    setArticleSearch('')
    setArticleStatusFilter('all')
    setArticleCategoryFilter('all')
    setArticleContentFilter('all')
    setArticleSort('newest')
    setArticlePage(1)
    setDetailsArticleId(null)
    setEditingId(normalizedItem.id)
    setArticleEditorOpen(true)
    photoEditBaseline.current = { ...normalizedItem }

    setArticleForm({
      ...EMPTY_ARTICLE,
      ...normalizedItem,
      body: bodyToText(normalizedItem.body),
      tags: Array.isArray(normalizedItem.tags) ? normalizedItem.tags.join(', ') : (normalizedItem.tags || '')
    })

    setImagePreview(normalizedItem.hero_image || '')
    setView('articles')
  }

  async function startPublishedArticleRevision(item) {
    if (!canEditArticles || !item?.id || item.status !== 'published') {
      return notify('Published-article editing permission is required.', 'error')
    }
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('prime_media_create_article_revision', { p_article_id: item.id })
      if (error) throw error
      const revisionId = data?.revision_id || data?.id
      const content = data?.content || item
      if (!revisionId) throw new Error('The revision service did not return a revision ID.')
      const normalizedItem = normalizeArticleRecord({ ...item, ...content, status: 'published' })
      setEditingId(String(item.id))
      setEditingRevisionId(String(revisionId))
      setArticleEditorOpen(true)
      setShowArticlePreview(false)
      setArticleForm({
        ...EMPTY_ARTICLE,
        ...normalizedItem,
        body: String(normalizedItem.body || ''),
        tags: Array.isArray(normalizedItem.tags) ? normalizedItem.tags.join(', ') : (normalizedItem.tags || '')
      })
      setImagePreview(normalizedItem.hero_image || '')
      setView('articles')
      notify('Private revision opened. The published article remains unchanged until an authorised reviewer approves the revision.')
    } catch (error) {
      notify(`Could not start article revision: ${error.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function reviewPublishedRevision(item, decision) {
    if (!canReviewArticles || (decision === 'approved' && !canApproveArticleRevisions)) {
      return notify('Your account does not have the required revision-review permission.', 'error')
    }
    const note = String(revisionNotes[item.id] || '').trim()
    if (decision === 'changes_requested' && note.length < 10) {
      return notify('Add a clear explanation of at least 10 characters before returning this revision.', 'error')
    }
    if (!window.confirm(decision === 'approved'
      ? `Approve the revised version of “${item.article_title}” and update the published article?`
      : `Return the revision of “${item.article_title}” for changes?`)) return
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('prime_media_review_article_revision', {
        p_revision_id: item.id, p_decision: decision, p_note: note || null
      })
      if (error) throw error
      if (data?.ok !== true) throw new Error(data?.error || 'The revision service did not confirm the action.')
      notify(decision === 'approved' ? 'Published article revision approved and applied.' : 'Revision returned to the editor with your note.')
      setRevisionNotes(current => ({ ...current, [item.id]: '' }))
      await Promise.all([loadArticleRevisions(), loadArticles()])
    } catch (error) {
      notify(`Revision review failed: ${error.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function submitArticleRevision() {
    if (!editingRevisionId) return
    if (!String(articleForm.title || '').trim() || !articleSlugPreview || duplicateSlug) {
      return notify('Correct the headline and unique URL slug before submitting.', 'error')
    }
    if (articleForm.hero_image_source && !httpsUrl(articleForm.hero_image_source)) {
      return notify('Use a valid HTTPS image source page.', 'error')
    }
    const videoInput = String(articleForm.video_url ?? '').trim()
    const safeVideo = safeVideoEmbedUrl(videoInput)
    if (videoInput && !safeVideo) {
      setNotice('Other embed hosts are not supported')
      return
    }
    const payload = {
      title: String(articleForm.title || '').trim(), slug: articleSlugPreview,
      category: articleForm.category, summary: String(articleForm.summary || '').trim(),
      seo_title: String(articleForm.seo_title || '').trim() || null,
      seo_description: String(articleForm.seo_description || '').trim() || null,
      body: articleForm.body,
      author_name: String(articleForm.author_name ?? '').trim() || resolvePublicByline(import.meta.env.VITE_PUBLIC_BYLINE),
      hero_image: String(articleForm.hero_image || '').trim() || null,
      hero_image_media_id: articleForm.hero_image_media_id || null,
      ...photoFields(String(articleForm.hero_image || '').trim() ? articleForm : emptyPhoto),
      video_url: safeVideo || null,
      featured: Boolean(articleForm.featured), breaking: Boolean(articleForm.breaking),
      tags: String(articleForm.tags ?? '').split(',').map(tag => tag.trim()).filter(Boolean)
    }
    setBusy(true)
    try {
      const saved = await supabase.rpc('prime_media_save_article_revision', { p_revision_id: editingRevisionId, p_content: payload })
      if (saved.error) throw saved.error
      const submitted = await supabase.rpc('prime_media_submit_article_revision', { p_revision_id: editingRevisionId })
      if (submitted.error) throw submitted.error
      if (submitted.data?.ok !== true) throw new Error('Revision submission was not confirmed.')
      notify('Revision submitted for independent editorial review. The current public article remains unchanged until approval.')
      resetArticleForm()
      setArticleEditorOpen(false)
      await Promise.all([loadArticles(), loadArticleRevisions().catch(() => {})])
    } catch (error) {
      notify(`Could not submit the article revision: ${error.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function setArticlePublicVisibility(item, nextVisible) {
    if (!canPublishArticles || item?.status !== 'published') return notify('Publication permission is required to change visibility.', 'error')
    const reason = window.prompt(`Reason for ${nextVisible ? 'restoring public visibility' : 'hiding'} this article (3–500 characters):`)
    if (reason === null) return
    if (reason.trim().length < 3 || reason.trim().length > 500) return notify('Enter a reason between 3 and 500 characters.', 'error')
    if (!window.confirm(`${nextVisible ? 'Show' : 'Hide'} “${item.title}” on the public website? The article will remain stored and its publication status will not change.`)) return
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('prime_media_set_article_visibility', {
        p_article_id: item.id, p_is_public: nextVisible, p_reason: reason.trim()
      })
      if (error) throw error
      if (data?.ok !== true) throw new Error('Visibility change was not confirmed.')
      notify(nextVisible ? 'Article restored to public viewing.' : 'Article hidden from public viewing; newsroom history retained.')
      await loadArticles()
    } catch (error) {
      notify(`Could not change article visibility: ${error.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  // Open a website draft directly from Automated News. Fetch the current row by
  // ID instead of relying on the dashboard's possibly stale article list.
  // The server-side draft status remains authoritative; this never publishes.
  async function openWebsiteDraftFromAutomation(articleId) {
    const targetId = String(articleId || '').trim()
    if (!targetId) {
      notify('The automated story does not have a linked website article ID.', 'error')
      return
    }

    try {
      const { data, error } = await supabase
        .from('articles')
        .select('*')
        .eq('id', targetId)
        .maybeSingle()

      if (error) throw error
      if (!data) throw new Error('The linked website article could not be found. Refresh Automated News and try again.')

      const currentStatus = String(data.status || '').trim().toLowerCase()
      const article = normalizeArticleRecord({ ...data, status: currentStatus })
      setArticles(current => [article, ...current.filter(row => String(row.id) !== targetId)])

      setArticleSearch('')
      setArticleStatusFilter('all')
      setArticleCategoryFilter('all')
      setArticleContentFilter('all')
      setArticleSort('newest')
      setArticlePage(1)

      if (currentStatus !== 'draft') {
        setArticleEditorOpen(false)
        setArticleForm(EMPTY_ARTICLE)
        setEditingId(null)
        setImagePreview('')
        photoEditBaseline.current = null
        setDetailsArticleId(article.id)
        setView('articles')
        notify(`This linked article is currently “${currentStatus || 'unknown'}”. It has been opened in Articles for inspection; only unpublished drafts can be edited.`, 'error')
        return
      }

      editArticle(article)
      notify('Automated website draft opened in the article editor. It remains unpublished until separately approved and published.')
    } catch (error) {
      notify(`Could not open the automated website draft: ${error?.message || 'Unknown error'}`, 'error')
    }
  }


  // ARTICLE EDITOR QUALITY CHECKS — client-side guidance; database remains authoritative.
  const articleSlugPreview = slugify(articleForm.slug || articleForm.title)
  const duplicateSlug = articles.some(article =>
    String(article.id) !== String(editingId) &&
    slugify(article.slug) === articleSlugPreview &&
    articleSlugPreview.length > 0
  )

  // SAVE ARTICLE
  async function saveArticle(event) {
    event.preventDefault()

    if (!String(articleForm.title ?? '').trim()) {
      return notify('Enter an article headline.', 'error')
    }

    if (!articleSlugPreview) {
      return notify('The headline or custom URL slug needs at least one letter or number.', 'error')
    }

    if (duplicateSlug) {
      return notify('This URL slug is already used by another article. Choose a unique slug.', 'error')
    }

    if (editingId && !editingRevisionId && String(articles.find(a => String(a.id) === String(editingId))?.status || '').trim().toLowerCase() !== 'draft') {
      return notify('This article is no longer an unpublished draft. Refresh the article list and reopen it before saving.', 'error')
    }

    if (articleForm.hero_image_source && !httpsUrl(articleForm.hero_image_source)) return notify('Use a valid HTTPS image source page.', 'error')
    // Image caption, alternative text and licence metadata are optional; rights checks remain separate.
    setBusy(true)

    try {
      const videoInput = String(articleForm.video_url ?? '').trim()
      const safeVideo = safeVideoEmbedUrl(videoInput)
      if (videoInput && !safeVideo) {
        setNotice('Other embed hosts are not supported')
        return
      }
      const payload = {
        title: String(articleForm.title ?? '').trim(),
        slug: articleSlugPreview,
        category: articleForm.category,
        summary: String(articleForm.summary ?? '').trim(),
        seo_title: String(articleForm.seo_title || '').trim() || null,
        seo_description: String(articleForm.seo_description || '').trim() || null,
        body: articleForm.body,
        author_name:
          String(articleForm.author_name ?? '').trim() || resolvePublicByline(import.meta.env.VITE_PUBLIC_BYLINE),
        hero_image: String(articleForm.hero_image ?? '').trim() || null,
        hero_image_media_id: articleForm.hero_image_media_id || null,
        ...photoFields(String(articleForm.hero_image ?? '').trim() ? articleForm : emptyPhoto),
        video_url: safeVideo || null,
        featured: Boolean(articleForm.featured),
        breaking: Boolean(articleForm.breaking),
        tags: String(articleForm.tags ?? '')
          .split(',')
          .map(t => t.trim())
          .filter(Boolean)
      }

      let result

      if (editingRevisionId) {
        const { data, error } = await supabase.rpc('prime_media_save_article_revision', {
          p_revision_id: editingRevisionId,
          p_content: payload
        })
        if (error) throw error
        if (data?.ok !== true) throw new Error('Revision save was not confirmed.')
        notify('Private revision saved. It is not public until an authorised reviewer approves it.')
        return
      }

      if (editingId) {
        const original = photoEditBaseline.current
        if (!original || String(original.id) !== String(editingId)) throw new Error('Reopen the draft before saving.')
        let request = supabase.from('articles').update(payload).eq('id', editingId).eq('status','draft')
        request = original.hero_image == null ? request.is('hero_image',null) : request.eq('hero_image',original.hero_image)
        request = original.hero_image_media_id == null ? request.is('hero_image_media_id',null) : request.eq('hero_image_media_id',original.hero_image_media_id)
        for (const key of Object.keys(emptyPhoto)) request = original[key] == null ? request.is(key,null) : request.eq(key,original[key])
        result = await request.select('id').maybeSingle()
        if (!result.error && !result.data) throw new Error('Draft status or featured photo changed. Reload before saving.')
      } else {
        result = await supabase
          .from('articles')
          .insert({ id: crypto.randomUUID(), ...payload, status: 'draft', published_at: null })
      }

      if (result.error) throw result.error

      notify(editingId ? 'Article updated successfully.' : 'Article created successfully.')

      resetArticleForm()
      setArticleEditorOpen(false)
      await loadArticles()
    } catch (error) {
      notify(`Article could not be saved: ${error.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }


  // SUBMIT DRAFT FOR EDITORIAL REVIEW
  async function submitArticleForReview(item) {
    if (item.status !== 'draft') {
      return notify('Only draft articles can be submitted for review.', 'error')
    }

    if (!window.confirm(`Submit “${item.title}” for editorial review?`)) return

    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('newsroom_editorial_manage', {
        p_article_id: String(item.id),
        p_action: 'submit'
      })
      if (error) throw error
      if (data?.error) throw new Error(data.error)

      notify('Article submitted to Editorial Review.')
      await loadArticles()
      if (canReviewArticles) setView('editorial')
    } catch (error) {
      notify(`Could not submit article: ${error.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }


  // PART 41: Only administrators can switch LIVE breaking coverage via the
  // role-checked Supabase function created in Part 40.
  async function toggleBreakingLive(item) {
    if (!isAdmin || item.status !== 'published' || !item.breaking) {
      notify('LIVE coverage requires an Administrator and a published Breaking News article.', 'error')
      return
    }
    const nextLive = !Boolean(item.is_live)
    const action = nextLive ? 'Start' : 'End'
    if (!window.confirm(`${action} LIVE coverage for “${item.title}”?`)) return

    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('newsroom_set_breaking_live', {
        p_article_id: String(item.id),
        p_is_live: nextLive
      })
      if (error) throw error
      if (!Array.isArray(data) || data.length !== 1 || data[0]?.is_live !== nextLive) {
        throw new Error('Supabase did not confirm the LIVE status change.')
      }
      await loadArticles()
      notify(nextLive ? 'LIVE breaking coverage started.' : 'LIVE breaking coverage ended.')
    } catch (error) {
      notify(`Could not change LIVE coverage: ${error.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  // ADMINISTRATOR: UNPUBLISH VIA SERVER-SIDE AUTHORIZATION
  async function unpublishArticle(item) {
    if (!isAdmin || item.status !== 'published') return
    if (!window.confirm(`Unpublish “${item.title}” and return it to drafts?`)) return

    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('newsroom_unpublish_article', {
        p_article_id: String(item.id)
      })
      if (error) throw error
      if (data?.ok !== true) throw new Error('Supabase did not confirm unpublishing.')
      notify('Article unpublished and returned to drafts.')
      await loadArticles()
    } catch (error) {
      notify(`Could not unpublish article: ${error.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  // PERMANENT DELETE: ADMINISTRATOR + DRAFT ONLY
  // Server-side function checks role and status and cleans up editorial workflow.
  async function deleteArticle(item) {
    if (!isAdmin || item.status !== 'draft') {
      return notify('Unpublish this article to Draft before permanently deleting it.', 'error')
    }
    if (!window.confirm(`Permanently delete draft “${item.title}”? This cannot be undone.`)) return

    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('newsroom_delete_draft_article', {
        p_article_id: String(item.id)
      })
      if (error) throw error
      if (data?.ok !== true) throw new Error('Supabase did not confirm deletion.')
      notify('Draft permanently deleted.')
      if (String(editingId) === String(item.id)) {
        resetArticleForm()
        setArticleEditorOpen(false)
      }
      setDetailsArticleId(current => String(current) === String(item.id) ? null : current)
      await loadArticles()
    } catch (error) {
      notify(`Could not delete draft: ${error.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }


  // IMAGE UPLOAD
  async function importBulkArticles(file) {
    if (!file) return
    if (!/\.zip$/i.test(file.name)) return notify('Upload a ZIP archive containing DOCX, TXT, Markdown or HTML article files.', 'error')
    if (file.size > 50 * 1024 * 1024) return notify('Bulk article ZIP must be 50 MB or smaller.', 'error')
    setBulkImportBusy(true)
    try {
      const parsed = await readBulkArticleArchive(file)
      if (!parsed.length) throw new Error('No supported article documents were found in the ZIP.')
      const slugCounts = new Map()
      const candidates = parsed.map((article, index) => {
        const title = article.title || `Imported article ${index + 1}`
        const base = slugify(title) || `imported-article-${index + 1}`
        const count = (slugCounts.get(base) || 0) + 1
        slugCounts.set(base, count)
        return { ...article, title, slug: count === 1 ? base : `${base}-${count}` }
      })
      const candidateSlugs = candidates.map(article => article.slug)
      const { data: existing, error: lookupError } = await supabase
        .from('articles').select('slug').in('slug', candidateSlugs)
      if (lookupError) throw lookupError
      const existingSlugs = new Set((existing || []).map(row => row.slug))
      const fresh = candidates.filter(article => !existingSlugs.has(article.slug))
      if (!fresh.length) throw new Error('All article headlines in this ZIP already exist. No duplicate drafts were created.')
      const rows = fresh.map(article => ({
        id: crypto.randomUUID(),
        title: article.title,
        slug: article.slug,
        category: article.category || 'News',
        summary: article.summary || '',
        body: article.body,
        author_name: article.author_name || resolvePublicByline(import.meta.env.VITE_PUBLIC_BYLINE),
        hero_image: null,
        hero_image_media_id: null,
        video_url: null,
        featured: false,
        breaking: false,
        tags: article.tags || [],
        status: 'draft',
        published_at: null
      }))
      const { error } = await supabase.from('articles').insert(rows)
      if (error) throw error
      notify(`${rows.length} articles imported as drafts${candidates.length > rows.length ? `; ${candidates.length - rows.length} duplicate headline(s) skipped` : ''}. Assign featured images from the Media Library before publication.`)
      await loadArticles()
    } catch (error) {
      notify(`Bulk import failed: ${error?.message || 'Unknown error'}`, 'error')
    } finally {
      setBulkImportBusy(false)
    }
  }

  async function importSingleArticle(file) {
    if (!file) return
    setSingleImportBusy(true)
    try {
      const parsed = await readArticleFile(file)
      const base = slugify(parsed.title) || `imported-article-${Date.now()}`
      let slug = base
      let suffix = 2
      while (true) {
        const alreadyLoaded = articles.some(article => slugify(article.slug) === slug)
        if (alreadyLoaded) { slug = `${base}-${suffix++}`; continue }
        const { data: existingSlug, error: slugError } = await supabase
          .from('articles').select('id').eq('slug', slug).maybeSingle()
        if (slugError) throw slugError
        if (!existingSlug) break
        slug = `${base}-${suffix++}`
        if (suffix > 100) throw new Error('Could not generate a unique article URL. Rename the document headline and retry.')
      }

      const row = {
        id: crypto.randomUUID(),
        title: parsed.title,
        slug,
        category: parsed.category || 'News',
        summary: parsed.summary || '',
        body: parsed.body,
        author_name: parsed.author_name || resolvePublicByline(import.meta.env.VITE_PUBLIC_BYLINE),
        hero_image: null,
        hero_image_media_id: null,
        video_url: null,
        featured: false,
        breaking: false,
        tags: parsed.tags || [],
        status: 'draft',
        published_at: null
      }
      const { error } = await supabase.from('articles').insert(row)
      if (error) throw error
      notify(`“${parsed.title}” imported as an unpublished draft. Add a featured image and complete editorial checks before review.`)
      await loadArticles()
      setArticleStatusFilter('draft')
      setArticleSearch(parsed.title)
      setView('articles')
    } catch (error) {
      notify(`Article file import failed: ${error?.message || 'Unknown error'}`, 'error')
    } finally {
      setSingleImportBusy(false)
    }
  }

  async function uploadArticleImage(file) {
    if (!file) return

    if (!file.type.startsWith('image/')) {
      return notify('Choose a valid image file.', 'error')
    }

    if (file.size > 5 * 1024 * 1024) {
      return notify('Image must be 5 MB or smaller.', 'error')
    }

    setBusy(true)

    try {
      const name = `${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '-')}`

      const { error } = await supabase
        .storage
        .from(MEDIA_BUCKET)
        .upload(name, file)

      if (error) throw error

      const { data } = supabase
        .storage
        .from(MEDIA_BUCKET)
        .getPublicUrl(name)

      setArticleForm(current => ({ ...current, ...emptyPhoto, hero_image: data.publicUrl }))
      setImagePreview(data.publicUrl)

      notify('Image uploaded and attached to the article.')
    } catch (error) {
      notify(`Image upload failed: ${error.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }


  // UPLOAD AN INLINE ARTICLE IMAGE (FEATURED IMAGE UPLOAD IS UNCHANGED)
  async function uploadInlineArticleImage(file) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      throw new Error('Choose a JPG, PNG or WebP image.')
    }
    if (file.size > 5 * 1024 * 1024) {
      throw new Error('Image must be 5 MB or smaller.')
    }
    const name = `inline-${crypto.randomUUID()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '-')}`
    const { error } = await supabase.storage.from(MEDIA_BUCKET).upload(name, file, {
      contentType: file.type,
      upsert: false
    })
    if (error) throw error
    const { data } = supabase.storage.from(MEDIA_BUCKET).getPublicUrl(name)
    return data.publicUrl
  }


  // MODERATE COMMENT
  async function moderateComment(item, status) {
    const kind = item.parent_id != null ? 'reply' : 'comment'

    if (!window.confirm(`${status === 'approved' ? 'Approve' : 'Reject'} this ${kind}?`)) return

    setBusy(true)

    try {
      const { error } = await supabase
        .from('article_comments')
        .update({ status })
        .eq('id', item.id)

      if (error) throw error

      notify(`${kind[0].toUpperCase()}${kind.slice(1)} ${status}.`)

      await loadComments()
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      setBusy(false)
    }
  }


  // DELETE COMMENT
  async function deleteComment(item) {
    if (!window.confirm('Permanently delete this comment or reply?')) return

    setBusy(true)

    try {
      const { error } = await supabase
        .from('article_comments')
        .delete()
        .eq('id', item.id)

      if (error) throw error

      notify('Comment/reply deleted.')

      await loadComments()
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      setBusy(false)
    }
  }


  async function submitOfficialCommentReply(item) {
    const reply = officialReplyDraft.trim()
    if (!canReviewArticles || !item?.id || reply.length < 3 || reply.length > 2000) {
      return notify('An authorised editor must enter an official reply of 3–2,000 characters.', 'error')
    }
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('prime_media_reply_to_reader_comment', {
        p_comment_id: String(item.id), p_reply: reply
      })
      if (error) throw error
      if (data?.ok !== true) throw new Error('Official reply was not confirmed.')
      setOfficialReplyTarget(null)
      setOfficialReplyDraft('')
      notify('Official Prime Media response published beneath the approved reader comment.')
    } catch (error) {
      notify(`Could not publish official reply: ${error.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  // SEND STAFF INVITATION — administrator access is also enforced server-side.
  async function createStaff(event) {
    event.preventDefault()

    if (!isAdmin) {
      return notify('Only administrators can invite staff.', 'error')
    }

    const address = staffEmail.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      return notify('Enter a valid staff email address.', 'error')
    }
    if (!['writer', 'editor', 'subadmin'].includes(staffRole)) {
      return notify('Select Writer, Editor or Subadmin.', 'error')
    }

    setBusy(true)
    try {
      const { data, error } = await supabase.functions.invoke('admin-create-user', {
        body: { action: 'invite_staff', email: address, role: staffRole, display_name: staffInviteName.trim() }
      })
      if (error) {
        // Edge Function errors sometimes include a more useful JSON response.
        let message = error.message || 'Request failed.'
        try {
          const response = error.context
          if (response?.clone) {
            const details = await response.clone().json()
            if (details?.error) message = details.error
          }
        } catch { /* Keep the original error message. */ }
        throw new Error(message)
      }
      if (data?.error) throw new Error(data.error)
      if (!data?.ok) throw new Error('Invitation was not confirmed by the server.')

      setStaffEmail('')
      setStaffInviteName('')
      setStaffRole('writer')
      notify(data.reissued ? 'Fresh invitation sent. The account remains paused until acceptance.' : data.account_type === 'existing'
        ? 'Secure sign-in link sent. Existing role, name and permissions remain unchanged until acceptance. Edit the display name separately in the directory.'
        : 'Staff invitation sent. The new account remains restricted until the recipient accepts.')
      try { await loadProfiles() } catch (refreshError) {
        notify(`Invitation initiated, but the team list could not refresh: ${refreshError.message}`, 'error')
      }
    } catch (error) {
      notify(`Staff invitation failed: ${error.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }


  async function saveStaffDisplayName(event) {
    event.preventDefault()
    if (!isAdmin || !staffNameEditor || busy || !staffStatusesLoaded) return
    const displayName = staffNameDraft.trim()
    if (!displayName || displayName.length > 100) return notify('Enter a name between 1 and 100 characters.', 'error')
    setBusy(true)
    try {
      const { data, error } = await supabase.functions.invoke('admin-manage-staff', {
        body: { action: 'set_display_name', user_id: staffNameEditor.id, display_name: displayName }
      })
      if (error || !data?.ok) throw new Error(data?.error || error?.message || 'Name was not saved.')
      setStaffNameEditor(null)
      setStaffNameDraft('')
      notify('Staff display name saved and audited.')
      await loadProfiles()
    } catch (error) {
      notify(`Staff name update failed: ${error.message}`, 'error')
    } finally { setBusy(false) }
  }

  // STAFF RESTRICTIONS — calls the verified administrator-only Edge Function.
  // Supabase Auth restrictions alone do not invalidate already issued JWTs.
  async function manageStaffStatus(profile, newStatus) {
    if (!isAdmin || !session?.user?.id) {
      return notify('Administrator access required.', 'error')
    }
    if (profile.id === session.user.id || profile.role === 'admin') {
      return notify('Administrator accounts cannot be restricted here.', 'error')
    }
    if (!['writer', 'editor', 'subadmin'].includes(profile.role)) {
      return notify('This account role cannot be managed here.', 'error')
    }
    if (!['active', 'paused', 'banned'].includes(newStatus) || !profile.has_auth_user || !staffStatusesLoaded) return
    if (newStatus === 'active' && !profile.can_reactivate) return notify('A verified staff email and completed first-time invitation are required for reactivation.', 'error')

    const emailLabel = profile.display_name || profile.email || 'the selected staff account'
    const verb = newStatus === 'active' ? 'reactivate' : newStatus === 'paused' ? 'pause' : 'ban'
    if (!window.confirm(`Do you want to ${verb} ${emailLabel}?\n\nThis action changes Supabase Auth access and is recorded in the audit history.`)) return

    let reason = ''
    if (newStatus !== 'active') {
      const entered = window.prompt(`Reason for ${verb}ing ${emailLabel} (required, maximum 500 characters):`)
      if (entered === null) return
      reason = entered.trim()
      if (!reason || reason.length > 500) {
        return notify('Enter a reason between 1 and 500 characters.', 'error')
      }
    }

    setBusy(true)
    try {
      const { data, error } = await supabase.functions.invoke('admin-manage-staff', {
        body: { action: 'set_status', user_id: profile.id, status: newStatus, reason }
      })
      if (error) {
        let message = error.message || 'Staff management request failed.'
        try {
          const details = await error.context?.clone?.().json()
          if (details?.error) message = details.error
        } catch { /* Preserve the original error. */ }
        throw new Error(message)
      }
      if (data?.error || !data?.ok) throw new Error(data?.error || 'Server did not confirm the update.')

      setStaffStatusChanges(previous => ({ ...previous, [profile.id]: newStatus }))
      notify(`${emailLabel}: account ${newStatus === 'active' ? 'reactivated' : newStatus}. Existing-session restrictions must still be enforced.`)
      await loadProfiles()
    } catch (error) {
      notify(`Staff management failed: ${error.message}`, 'error')
      // A partial provider failure may have persisted the database restriction.
      await loadProfiles().catch(() => {})
    } finally {
      setBusy(false)
    }
  }


  // CHANGE STAFF ROLE
  async function changeStaffRole(profile, nextRole) {
    if (!staffStatusesLoaded || !profile.has_auth_user || profile.account_kind !== 'email' || !profile.email_verified || !profile.can_reactivate) return notify('Verify the staff email and complete invitation acceptance before changing this role.', 'error')
    if (!isAdmin) {
      return notify('Administrator permission required.', 'error')
    }

    if (profile.id === session.user.id || profile.role === 'admin') {
      return notify('Administrator accounts cannot be changed here.', 'error')
    }
    if (!['writer', 'editor', 'subadmin'].includes(nextRole)) {
      return notify('Select Writer, Editor or Subadmin.', 'error')
    }

    setBusy(true)

    try {
      const { error } = await supabase
        .from('profiles')
        .update({ role: nextRole })
        .eq('id', profile.id)

      if (error) throw error

      notify('Staff role updated.')

      await loadProfiles()
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      setBusy(false)
    }
  }


  // MEDIA LIBRARY
  function mediaUrl(name) {
    return supabase
      .storage
      .from(MEDIA_BUCKET)
      .getPublicUrl(name)
      .data.publicUrl
  }


  async function deleteMedia(file) {
    if (!window.confirm(`Delete image “${file.name}”?`)) return

    setBusy(true)

    try {
      const { error } = await supabase
        .storage
        .from(MEDIA_BUCKET)
        .remove([file.name])

      if (error) throw error

      notify('Image deleted.')

      await loadMedia()
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      setBusy(false)
    }
  }


  // LOGIN SCREEN
  if (!supabase) {
    return (
      <main className="admin-center">
        <h2>Supabase client missing</h2>
        <p>Check src/supabaseClient.js.</p>
      </main>
    )
  }

  if (authLoading) {
    return <main className="admin-center">Checking administrator session…</main>
  }


  if (!session) {
    return (
      <main className="admin-login-page">
        <form className="admin-login-card" onSubmit={login}>
          <div className="admin-logo-mark">PM</div>

          <p className="admin-kicker">THE PRIME MEDIA</p>

          <h1>Newsroom sign in</h1>

          <p className="admin-muted">Use your authorised newsroom account.</p>

          {notice.text && (
            <div className={`admin-alert admin-alert-${notice.type}`}>{notice.text}</div>
          )}

          <label>
            Email address
            <input
              type="email"
              autoComplete="username"
              value={email}
              onChange={e => setEmail(e.target.value)}
              required
            />
          </label>

          <label>
            Password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              required
            />
          </label>

          <button className="admin-button admin-primary admin-full" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>

          <a className="admin-back-link" href="/">← Return to website</a>
        </form>
      </main>
    )
  }


  if (!role) {
    return <main className="admin-center">Verifying newsroom permissions…</main>
  }

  if (!['admin', 'subadmin', 'editor', 'writer'].includes(role)) {
    return (
      <main className="admin-center" style={{ padding: 28, textAlign: 'center' }}>
        <section className="admin-panel" style={{ maxWidth: 520, width: '100%', padding: 28 }}>
          <h1 style={{ marginTop: 0 }}>Newsroom access required</h1>
          <p>Your current account is not registered as an authorised newsroom staff member.</p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
            <button type="button" className="admin-button admin-primary" onClick={logout} disabled={busy}>Sign out</button>
            <a className="admin-button admin-light" href="/">Return to website</a>
          </div>
        </section>
      </main>
    )
  }

  const navGroups = NAV_GROUPS.map(group => ({
    ...group,
    items: group.items.filter(([id]) =>
      (!['users', 'settings', 'automation', 'comments', 'ads', 'newsletter', 'revenue'].includes(id) || isAdmin) &&
      (id !== 'staff-permissions' || canManageStaffPermissions) &&
      (id !== 'editorial' || canReviewArticles) &&
      (id !== 'revisions' || canReviewArticles) &&
      (id !== 'support' || ['admin', 'editor'].includes(role)) &&
      (id !== 'media' || mediaPermission) &&
      (id !== 'historical-images' || mediaPermission)
    )
  })).filter(group => group.items.length > 0)


  // MAIN DASHBOARD
  return (
    <div className="admin-shell">

      <aside className="admin-sidebar">

        <a href="/" className="admin-logo">
          <span className="admin-logo-mark">PM</span>
          <span>
            <b>PRIME MEDIA</b>
            <small>NEWSROOM</small>
          </span>
        </a>

        <div className="admin-sidebar-divider" />

        <div className="admin-nav-groups">
          {navGroups.map(group => (
            <section className="admin-nav-group" key={group.label}>
              <p className="admin-nav-heading">{group.label}</p>
              <nav className="admin-nav" aria-label={group.label.toLowerCase()}>
                {group.items.map(([id, label, icon]) => (
                  <button
                    type="button"
                    key={id}
                    className={view === id ? 'active' : ''}
                    aria-current={view === id ? 'page' : undefined}
                    onClick={() => {
                      if (id !== 'articles') {
                        setArticleEditorOpen(false)
                      } else if (view !== 'articles') {
                        // Show newly converted automated drafts when the editor returns to Articles.
                        setArticleSearch('')
                        setArticleStatusFilter('all')
                        setArticleCategoryFilter('all')
                        setArticleContentFilter('all')
                        setArticlePage(1)
                      }
                      setView(id)
                    }}
                  >
                    <span className="admin-nav-icon" aria-hidden="true">{icon}</span>
                    <span className="admin-nav-label">{label}</span>

                    {id === 'comments' && pending.length > 0 && (
                      <b className="admin-nav-count">{pending.length > 99 ? '99+' : pending.length}</b>
                    )}
                    {id === 'support' && chatUnreadCount > 0 && (
                      <b className="admin-nav-count">{chatUnreadCount > 99 ? '99+' : chatUnreadCount}</b>
                    )}
                  </button>
                ))}
              </nav>
            </section>
          ))}
        </div>

        <div className="admin-sidebar-bottom">
          <i />
          <span>
            <b>{loading ? 'Refreshing data…' : 'Workspace active'}</b>
            <small>{isAdmin ? 'Administrator access' : `${role || 'Staff'} access`}</small>
          </span>
        </div>

      </aside>


      <main className="admin-main">

        <header className="admin-topbar">

          <a className="admin-topbar-brand" href="/" aria-label="Prime Media public website">
            <span className="admin-topbar-brand-name">Prime<span>Media</span></span>
            <span className="admin-topbar-brand-divider" aria-hidden="true" />
            <span className="admin-topbar-brand-context">Newsroom Command Centre</span>
          </a>

          <div className="admin-global-search-wrap">

            <span className="admin-global-search-icon" aria-hidden="true">⌕</span>

            <input
              className="admin-global-search"
              ref={globalSearchRef}
              type="search"
              value={globalSearch}
              onChange={event => setGlobalSearch(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && globalResults[0]) {
                  openGlobalResult(globalResults[0])
                }

                if (event.key === 'Escape') {
                  setGlobalSearch('')
                }
              }}
              placeholder="Search articles, comments, staff..."
              aria-label="Search newsroom (Ctrl+K)"
              title="Press Ctrl+K (or Cmd+K on Mac) to search the newsroom"
            />

            {globalSearch.trim() && (
              <div className="admin-global-search-results">
                {globalResults.length === 0 ? (
                  <p>No matching newsroom records.</p>
                ) : (
                  globalResults.map(result => (
                    <button
                      type="button"
                      key={`${result.type}-${result.id}`}
                      onClick={() => openGlobalResult(result)}
                    >
                      <span className="admin-search-result-type">{result.type}</span>
                      <span className="admin-search-result-copy">
                        <b>{result.title}</b>
                        <small>{result.detail}</small>
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}

          </div>


          <div className="admin-topbar-right">

            <button
              type="button"
              className="admin-quick-create"
              onClick={openNewArticle}
            >
              <span aria-hidden="true">＋</span>
              Quick Create
            </button>

            <a className="admin-website-link" href="/">View website ↗</a>

            <div className="admin-user-block">

              <span className="admin-user-avatar" aria-hidden="true">
                {(session.user.email || 'N').charAt(0).toUpperCase()}
              </span>

              <span className="admin-user-details">
                <b title={session.user.email}>
                  {session.user.user_metadata?.full_name ||
                    (session.user.email || 'Editor').split('@')[0]}
                </b>
                <small>{session.user.email}</small>
              </span>

              <button className="admin-signout-small" onClick={logout} disabled={busy}>
                Sign out
              </button>

            </div>


            {/* Notification bell at the far-right end of the top header. */}
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', flexShrink: 0, marginLeft: 8 }}>
              <button
                type="button"
                className="admin-notification-button"
                onClick={() => setNotificationOpen(open => !open)}
                aria-expanded={notificationOpen}
                aria-haspopup="true"
                aria-controls="newsroom-notifications"
                aria-label={`${pending.length} pending comments. Toggle notifications`}
                title="Newsroom notifications"
              >
                <span aria-hidden="true" style={{ fontSize: 21, lineHeight: 1 }}>🔔</span>
                {pending.length > 0 && <b>{pending.length > 99 ? '99+' : pending.length}</b>}
              </button>

              {notificationOpen && (
                <div
                  id="newsroom-notifications"
                  role="region"
                  aria-label="Newsroom notifications"
                  style={{ position: 'absolute', zIndex: 50, right: 0, top: 'calc(100% + 12px)', width: 'min(370px, 90vw)', maxHeight: '65vh', overflowY: 'auto', background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, boxShadow: '0 14px 40px rgba(15,23,42,.16)', padding: 16, color: '#0f172a' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <strong>Newsroom notifications</strong>
                    <button type="button" onClick={() => setNotificationOpen(false)} aria-label="Close notifications" style={{ cursor: 'pointer', background: 'transparent', border: 0, fontSize: 22 }}>×</button>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setCommentFilter('pending'); setCommentSearch(''); setView('comments'); setNotificationOpen(false) }}
                    style={{ display: 'block', margin: '14px 0', width: '100%', textAlign: 'left', background: '#f8faff', borderRadius: 9, border: '1px solid #e2e8f0', padding: 12, cursor: 'pointer' }}
                  >
                    <strong>{pending.length} pending comment{pending.length === 1 ? '' : 's'}</strong>
                    <small style={{ display: 'block', color: '#64748b', marginTop: 4 }}>Open comment moderation</small>
                  </button>
                  <strong style={{ display: 'block', marginBottom: 8, fontSize: 13 }}>Recent activity</strong>
                  {recentNewsroomActivity.length === 0 ? (
                    <p style={{ color: '#64748b', marginBottom: 0 }}>No recent article or comment activity.</p>
                  ) : recentNewsroomActivity.slice(0, 5).map(item => (
                    <button
                      type="button"
                      key={item.key}
                      onClick={() => { openActivityItem(item); setNotificationOpen(false) }}
                      style={{ display: 'block', width: '100%', textAlign: 'left', border: 0, borderTop: '1px solid #e2e8f0', padding: '10px 0', background: 'transparent', cursor: 'pointer' }}
                    >
                      <strong style={{ display: 'block', overflowWrap: 'anywhere', fontSize: 13 }}>{item.title}</strong>
                      <small style={{ display: 'block', marginTop: 4, color: '#64748b' }}>{item.description} · {dateLabel(item.time)}</small>
                    </button>
                  ))}
                  <small style={{ color: '#64748b', display: 'block', marginTop: 8 }}>Updates appear when newsroom data is refreshed. This is not a real-time push notification service.</small>
                </div>
              )}
            </div>

          </div>

        </header>


        {notice.text && (
          <div className={`admin-alert admin-alert-${notice.type}`} role="status">
            {notice.text}

            <button
              onClick={() => setNotice({ text: '', type: 'success' })}
              aria-label="Dismiss"
            >
              ×
            </button>
          </div>
        )}


        {/* OVERVIEW */}
        {view === 'overview' && (
          <section className="admin-content">

            <div className="admin-welcome-banner">

              <div className="admin-welcome-copy">
                <p className="admin-welcome-eyebrow">NEWSROOM OVERVIEW</p>

                <h2>
                  Welcome back, {
                    session.user.user_metadata?.full_name ||
                    (session.user.email || 'Editor').split('@')[0]
                  }
                </h2>

                <p>Here's the pulse of your publication right now.</p>
              </div>

              <div className="admin-welcome-actions">
                <button
                  type="button"
                  className="admin-welcome-primary"
                  onClick={openNewArticle}
                >
                  ＋ New Article
                </button>

                <button
                  type="button"
                  className="admin-welcome-secondary"
                  onClick={() => {
                    setCommentFilter('pending')
                    setView('comments')
                  }}
                >
                  Review Comments
                </button>
              </div>

            </div>


            {canViewAllTasks && <PrimeStageOverview onInspect={{
              canOpen: (destination) => navGroups.some(group => group.items.some(([id]) => id === destination)),
              open: destination => setView(destination)
            }} />}
            <div className="admin-stats-grid admin-overview-stats admin-workflow-stats">
              <StatCard
                icon="▤"
                tone="blue"
                label="Drafts"
                value={drafts.length}
                detail="Awaiting editorial work"
              />

              <StatCard
                icon="⌛"
                tone="amber"
                label="In review"
                value={articlesInReview.length}
                detail="Awaiting editorial decision"
              />

              <StatCard
                icon="✓"
                tone="green"
                label="Ready to publish"
                value={articlesReadyToPublish.length}
                detail={`${scheduledArticles.length} scheduled`}
              />

              <StatCard
                icon="▣"
                tone="purple"
                label="Published"
                value={published.length}
                detail={`${publishedThisWeek} published this week`}
              />

              <StatCard
                icon="☷"
                tone="rose"
                label="Pending comments"
                value={pending.length}
                detail="Reader moderation queue"
              />
            </div>


            {/* Quick content pipeline: uses article statuses already loaded from Supabase. */}
            <section className="admin-panel" aria-label="Content pipeline">
              <div className="admin-panel-heading">
                <div>
                  <h3>Content pipeline</h3>
                  <p>Choose a status to open its articles. Counts refresh with newsroom data.</p>
                </div>
                <button type="button" className="admin-link-button" onClick={() => {
                  setArticleStatusFilter('all')
                  setArticleCategoryFilter('all')
                  setArticleSearch('')
                  setView('articles')
                }}>All articles →</button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: 12 }}>
                {['draft', 'published', ...new Set(articles.map(article => article.status).filter(status => status && status !== 'draft' && status !== 'published'))].map(status => {
                  const count = articles.filter(article => article.status === status).length
                  return (
                    <button
                      type="button"
                      key={status}
                      className="admin-button admin-light"
                      onClick={() => {
                        setArticleSearch('')
                        setArticleStatusFilter(status)
                        setArticleCategoryFilter('all')
                        setView('articles')
                      }}
                      style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8, padding: 16, minHeight: 90 }}
                      aria-label={`View ${count} ${status} articles`}
                    >
                      <strong style={{ fontSize: 24, lineHeight: 1 }}>{count.toLocaleString()}</strong>
                      <span style={{ textTransform: 'capitalize' }}>{status.replaceAll('_', ' ')}</span>
                    </button>
                  )
                })}
              </div>
            </section>

            {/* PART 18: Category insights. Uses existing articles; no new SQL. */}
            <section className="admin-panel" aria-label="Article category insights">
              <div className="admin-panel-heading">
                <div>
                  <h3>Article categories</h3>
                  <p>See where your newsroom content is concentrated. Select a category to manage its articles.</p>
                </div>
                <span className="admin-chart-period">{categoryDistribution.length} CATEGORIES</span>
              </div>
              {categoryDistribution.length === 0 ? (
                <EmptyState title="No article categories yet" detail="Create an article to see its category here." />
              ) : (
                <div style={{ display: 'grid', gap: 12, paddingTop: 8 }}>
                  {categoryDistribution.slice(0, 8).map(({ category, count }) => {
                    const percent = articles.length ? Math.round(count / articles.length * 100) : 0
                    return (
                      <button
                        key={category}
                        type="button"
                        className="admin-button admin-light"
                        onClick={() => {
                          setArticleSearch('')
                          setArticleStatusFilter('all')
                          setArticleCategoryFilter(category)
                          setArticlePage(1)
                          setView('articles')
                        }}
                        style={{ display: 'block', width: '100%', textAlign: 'left', padding: '12px 14px' }}
                        aria-label={`View ${count} articles in ${category}`}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 8 }}>
                          <strong>{category}</strong>
                          <span>{count.toLocaleString()} articles · {percent}%</span>
                        </span>
                        <span style={{ display: 'block', height: 7, borderRadius: 999, background: '#e2e8f0', overflow: 'hidden' }}>
                          <span style={{ display: 'block', height: '100%', width: `${percent}%`, background: '#6952e8', borderRadius: 999 }} />
                        </span>
                      </button>
                    )
                  })}
                  {categoryDistribution.length > 8 && (
                    <p style={{ margin: 0, color: '#64748b' }}>
                      Showing the eight largest categories out of {categoryDistribution.length}.
                    </p>
                  )}
                </div>
              )}
            </section>

            {/* PART 19: Draft follow-up uses existing creation dates only. */}
            <section className="admin-panel" aria-label="Draft follow-up">
              <div className="admin-panel-heading">
                <div>
                  <h3>Draft follow-up</h3>
                  <p>Draft articles created more than seven days ago. Review or finish them when ready.</p>
                </div>
                <span className="admin-chart-period">{olderDrafts.length} OLDER DRAFTS</span>
              </div>
              {olderDrafts.length === 0 ? (
                <EmptyState
                  title="No older drafts to review"
                  detail="Drafts older than seven days will appear here automatically."
                />
              ) : (
                <div className="admin-recent-list">
                  {olderDrafts.slice(0, 6).map(article => (
                    <div className="admin-list-row" key={`older-draft-${article.id}`}>
                      <span className="admin-list-number" aria-hidden="true">✎</span>
                      <div className="admin-list-copy">
                        <b>{article.title || 'Untitled draft'}</b>
                        <small>Created {dateLabel(article.created_at)} · {article.category || 'Uncategorised'}</small>
                      </div>
                      <button
                        type="button"
                        className="admin-button admin-light"
                        onClick={() => editArticle(article)}
                        disabled={busy}
                      >
                        Open draft
                      </button>
                    </div>
                  ))}
                  {olderDrafts.length > 6 && (
                    <button
                      type="button"
                      className="admin-button admin-light"
                      onClick={() => {
                        setArticleSearch('')
                        setArticleStatusFilter('draft')
                        setArticleCategoryFilter('all')
                        setArticlePage(1)
                        setView('articles')
                      }}
                    >
                      View all drafts
                    </button>
                  )}
                </div>
              )}
            </section>

            {/* PART 20: Editorial queue snapshot (read-only, no new RPC). */}
            <section className="admin-panel" aria-label="Editorial queue snapshot">
              <div className="admin-panel-heading">
                <div>
                  <h3>Editorial queue snapshot</h3>
                  <p>Articles awaiting an editorial step, including reviews and scheduled stories.</p>
                </div>
                <span className="admin-chart-period">{editorialQueueSnapshot.length} IN PROGRESS</span>
              </div>
              {editorialQueueSnapshot.length === 0 ? (
                <EmptyState title="Nothing in the editorial queue" detail="Articles with a review or scheduling status will appear here." />
              ) : (
                <div className="admin-recent-list">
                  {editorialQueueSnapshot.slice(0, 6).map(article => (
                    <div className="admin-list-row" key={`editorial-queue-${article.id}`}>
                      <span className="admin-list-number" aria-hidden="true">↗</span>
                      <div className="admin-list-copy">
                        <b>{article.title || 'Untitled article'}</b>
                        <small><StatusBadge value={article.status} /> · Created {dateLabel(article.created_at)}</small>
                      </div>
                      <button
                        type="button"
                        className="admin-button admin-light"
                        onClick={() => {
                          if (canReviewArticles) {
                            setView('editorial')
                          } else {
                            setArticleSearch(article.title || '')
                            setArticleStatusFilter('all')
                            setArticleCategoryFilter('all')
                            setArticlePage(1)
                            setView('articles')
                          }
                        }}
                      >
                        {canReviewArticles ? 'Open review' : 'Find article'}
                      </button>
                    </div>
                  ))}
                  {editorialQueueSnapshot.length > 6 && (
                    <button type="button" className="admin-button admin-light" onClick={() => setView(canReviewArticles ? 'editorial' : 'articles')}>
                      View full queue
                    </button>
                  )}
                </div>
              )}
            </section>

            {/* PART 21: Published article quality alerts, informational only. */}
            <section className="admin-panel" aria-label="Published article quality checks">
              <div className="admin-panel-heading">
                <div>
                  <h3>Published article quality checks</h3>
                  <p>Find live stories missing key content. Checks are advisory, not proof of SEO performance.</p>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                  <span className="admin-chart-period">{publicationQualityAlerts.length} NEED REVIEW</span>
                  {isAdmin && (
                    <button
                      type="button"
                      className="admin-button admin-light"
                      onClick={exportPublicationQualityReport}
                      disabled={publicationQualityAlerts.length === 0}
                      title="Download all published-article content issues as CSV"
                    >
                      Export quality report
                    </button>
                  )}
                </div>
              </div>
              {publicationQualityAlerts.length === 0 ? (
                <EmptyState title="No missing content found" detail="Published articles have a slug, summary, image, and body in the loaded records." />
              ) : (
                <div className="admin-recent-list">
                  {publicationQualityAlerts.slice(0, 5).map(({ article, missing }) => (
                    <div className="admin-list-row" key={`quality-${article.id}`}>
                      <span className="admin-list-number" aria-hidden="true">!</span>
                      <div className="admin-list-copy">
                        <b>{article.title || 'Untitled published article'}</b>
                        <small>Missing: {missing.join(', ')}</small>
                      </div>
                      <button
                        type="button"
                        className="admin-button admin-light"
                        onClick={() => openPublicationQualityDetails(article)}
                      >
                        View details
                      </button>
                    </div>
                  ))}
                  {publicationQualityAlerts.length > 5 && (
                    <p style={{ margin: '12px 0 0' }}>
                      Showing 5 of {publicationQualityAlerts.length} published articles needing review.
                    </p>
                  )}
                </div>
              )}
            </section>

            {/* PART 25: Possible duplicate headlines and URL slugs. No writes. */}
            <section className="admin-panel" aria-label="Possible duplicate articles">
              <div className="admin-panel-heading">
                <div>
                  <h3>Duplicate article checks</h3>
                  <p>Review matching URL slugs and headlines before they create conflicting links or repeated stories.</p>
                </div>
                <span className="admin-chart-period">{duplicateArticleGroups.length} POSSIBLE MATCHES</span>
              </div>
              {duplicateArticleGroups.length === 0 ? (
                <EmptyState title="No duplicate slugs or headlines detected" detail="Checks are based on the articles currently loaded in this dashboard." />
              ) : (
                <div className="admin-recent-list">
                  {duplicateArticleGroups.slice(0, 8).map(group => (
                    <div className="admin-list-row" key={`${group.kind}-${group.value}`}>
                      <span className="admin-list-number" aria-hidden="true">!</span>
                      <div className="admin-list-copy">
                        <b>{group.kind}: {group.articles[0]?.[group.kind === 'URL slug' ? 'slug' : 'title'] || group.value}</b>
                        <small>{group.articles.length} matching articles · Review before making changes</small>
                      </div>
                      <button type="button" className="admin-button admin-light" onClick={() => inspectDuplicateArticles(group)}>
                        Find articles
                      </button>
                    </div>
                  ))}
                  {duplicateArticleGroups.length > 8 && (
                    <p style={{ margin: '12px 0 0' }}>
                      Showing 8 of {duplicateArticleGroups.length} possible duplicate groups.
                    </p>
                  )}
                </div>
              )}
            </section>

            <PublishingTrendChart articles={articles} />


            {/* READERSHIP ANALYTICS SECTION */}
            {isAdmin && (
              <div className="admin-readership-section">

                <div className="admin-panel-heading">
                  <div>
                    <h3>Audience & Readership Analytics</h3>
                    <p>Understand how readers interact with your articles.</p>
                  </div>

                  <button
                    type="button"
                    className="admin-link-button"
                    onClick={() => loadAnalytics()}
                    disabled={analyticsLoading}
                  >
                    {analyticsLoading ? 'Loading...' : '↻ Refresh readership'}
                  </button>
                </div>

                <div className="admin-stats-grid">
                  <StatCard
                    icon="◉"
                    tone="purple"
                    label="Total article views"
                    value={totalArticleViews.toLocaleString()}
                    detail="All recorded article views"
                  />

                  <StatCard
                    icon="♙"
                    tone="blue"
                    label="Unique readers"
                    value={lifetimeUniqueReaders.toLocaleString()}
                    detail="Distinct browser/device visitor IDs"
                  />

                  <StatCard
                    icon="◷"
                    tone="green"
                    label="Today's readership"
                    value={todaysReadership.toLocaleString()}
                    detail="Article views today"
                  />

                  <StatCard
                    icon="▤"
                    tone="amber"
                    label="Last 7 days"
                    value={sevenDayReadership.toLocaleString()}
                    detail="Article views in seven days"
                  />

                  <StatCard
                    icon="▦"
                    tone="rose"
                    label="Last 30 days"
                    value={thirtyDayReadership.toLocaleString()}
                    detail="Article views in thirty days"
                  />
                </div>

                <ReadershipTrendChart dailyViews={dailyViewsForChart} />

                <TopArticlesPanel articles={mostReadArticles} />

              </div>
            )}


            {/* INDIVIDUAL ARTICLE PERFORMANCE REPORTS — administrators only */}
            {isAdmin && (
              <ArticlePerformancePanel
                articles={articlePerformance}
                loading={performanceLoading}
                performanceRange={performanceRange}
                onRangeChange={range => {
                  setPerformanceRange(range)
                  loadArticlePerformance(range)
                }}
                onRefresh={() => loadArticlePerformance(performanceRange)}
              />
            )}


            {/* DRAFT CONTENT READINESS — helps editors find incomplete stories */}
            <section className="admin-panel" aria-label="Draft content readiness">
              <div className="admin-panel-heading">
                <div>
                  <h3>Draft content readiness</h3>
                  <p>Check for missing essentials before submitting a story for review.</p>
                </div>
                <span className="admin-chart-period">
                  {draftsNeedingAttention.length} NEED ATTENTION
                </span>
              </div>
              {draftReadiness.length === 0 ? (
                <EmptyState title="No drafts yet" detail="New draft articles will appear here." />
              ) : draftsNeedingAttention.length === 0 ? (
                <p className="admin-muted">All {draftReadiness.length} drafts have a headline, slug, summary, body and hero image.</p>
              ) : (
                <div className="admin-recent-list">
                  {draftsNeedingAttention.slice(0, 6).map(({ article, missing }) => (
                    <div key={article.id} className="admin-list-row" style={{ gap: 14, flexWrap: 'wrap' }}>
                      <span className="admin-list-number" aria-hidden="true">!</span>
                      <div className="admin-list-copy" style={{ flex: 1, minWidth: 180 }}>
                        <b>{article.title || 'Untitled draft'}</b>
                        <small>Missing: {missing.join(', ')}</small>
                      </div>
                      <button
                        type="button"
                        className="admin-button admin-light"
                        onClick={() => editArticle(article)}
                      >
                        Open draft
                      </button>
                    </div>
                  ))}
                  {draftsNeedingAttention.length > 6 && (
                    <p className="admin-muted">And {draftsNeedingAttention.length - 6} more drafts needing attention.</p>
                  )}
                </div>
              )}
              <p className="admin-muted" style={{ marginTop: 12, fontSize: 12 }}>
                Suggestions only. Missing hero images do not prevent saving drafts. Editorial approval rules are unchanged.
              </p>
            </section>

            {/* RECENT NEWSROOM ACTIVITY — DERIVED FROM ARTICLE/COMMENT RECORDS */}
            <section className="admin-panel" aria-label="Recent newsroom activity">
              <div className="admin-panel-heading">
                <div>
                  <h3>Recent newsroom activity</h3>
                  <p>Recent article creations, publications and reader comments</p>
                </div>
                <button type="button" className="admin-link-button" onClick={() => refreshAll()} disabled={loading}>
                  {loading ? 'Refreshing…' : '↻ Refresh activity'}
                </button>
              </div>
              {recentNewsroomActivity.length === 0 ? (
                <EmptyState title="No recent activity" detail="Article and comment activity will appear here as your newsroom grows." />
              ) : (
                <div className="admin-recent-list">
                  {recentNewsroomActivity.map(item => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => openActivityItem(item)}
                      title={item.kind === 'article' ? 'Open article management' : 'Open comment management'}
                      style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 14, padding: '12px 4px', border: 0, borderBottom: '1px solid #e2e8f0', background: 'transparent', cursor: 'pointer', color: 'inherit', textAlign: 'left' }}
                    >
                      <span aria-hidden="true" style={{ fontSize: 20, minWidth: 28 }}>{item.kind === 'article' ? '▤' : '☷'}</span>
                      <span style={{ minWidth: 0, flex: 1 }}>
                        <strong style={{ display: 'block', overflowWrap: 'anywhere' }}>{item.title}</strong>
                        <small style={{ color: '#64748b' }}>{item.description} · {dateLabel(item.time)}</small>
                      </span>
                      <StatusBadge value={item.status} />
                      <span aria-hidden="true">→</span>
                    </button>
                  ))}
                </div>
              )}
              <p className="admin-muted" style={{ marginTop: 12, fontSize: 12 }}>
                Activity is based on existing records. It is not a complete change or security audit log.
              </p>
            </section>

            <div className="admin-overview-grid">

              <section className="admin-panel admin-recent-articles">

                <div className="admin-panel-heading">
                  <div>
                    <h3>Recent articles</h3>
                    <p>Your latest newsroom content</p>
                  </div>

                  <button className="admin-link-button" onClick={() => setView('articles')}>
                    Manage articles <span>→</span>
                  </button>
                </div>

                {articles.length === 0 ? (
                  <EmptyState
                    title="No articles yet"
                    detail="Create your first article to get your newsroom started."
                  />
                ) : (
                  <div className="admin-recent-list">
                    {articles.slice(0, 6).map((a, index) => (
                      <div className="admin-list-row" key={a.id}>
                        <span className="admin-list-number">
                          {String(index + 1).padStart(2, '0')}
                        </span>

                        <div className="admin-list-copy">
                          <b>{a.title}</b>
                          <small>
                            <span>{a.category || 'Uncategorised'}</span>
                            <span className="admin-dot-separator">·</span>
                            <span>{dateLabel(a.created_at)}</span>
                          </small>
                        </div>

                        <StatusBadge value={a.status} />
                      </div>
                    ))}
                  </div>
                )}

              </section>


              <div className="admin-overview-side">

                <section className="admin-panel admin-engagement-panel">

                  <div className="admin-panel-heading">
                    <div>
                      <h3>Reader engagement</h3>
                      <p>Comment activity and moderation</p>
                    </div>

                    <button className="admin-link-button" onClick={() => setView('comments')}>
                      Open comments <span>→</span>
                    </button>
                  </div>

                  <div className="admin-mini-stats">
                    <div><b>{pending.length}</b><small>Pending</small></div>
                    <div><b>{approved.length}</b><small>Approved</small></div>
                    <div><b>{replies.length}</b><small>Replies</small></div>
                  </div>

                  <div className="admin-activity-heading">
                    <b>Latest reader comments</b>
                    <span>{comments.length} total</span>
                  </div>

                  {comments.length === 0 ? (
                    <p className="admin-muted admin-no-activity">
                      No reader comments have been received yet.
                    </p>
                  ) : (
                    <div className="admin-comment-previews">
                      {comments.slice(0, 3).map(c => (
                        <article className="admin-comment-preview" key={c.id}>
                          <div className="admin-comment-preview-top">
                            <b>{c.author_name || 'Anonymous reader'}</b>
                            <StatusBadge value={c.status} />
                          </div>

                          <p>{c.comment}</p>

                          <small>
                            {getArticleTitle(c.article_id)}
                            {' · '}
                            {dateLabel(c.created_at)}
                          </small>
                        </article>
                      ))}
                    </div>
                  )}

                </section>


                <section className="admin-panel admin-quick-panel">

                  <div className="admin-panel-heading">
                    <div>
                      <h3>Quick actions</h3>
                      <p>Common newsroom tasks</p>
                    </div>
                  </div>

                  <div className="admin-quick-actions">

                    <button
                      type="button"
                      onClick={openNewArticle}
                    >
                      <span className="admin-quick-icon">＋</span>
                      <span>
                        <b>Write an article</b>
                        <small>Open the article editor</small>
                      </span>
                      <span className="admin-quick-arrow">→</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setCommentFilter('pending')
                        setView('comments')
                      }}
                    >
                      <span className="admin-quick-icon">☷</span>
                      <span>
                        <b>Moderate comments</b>
                        <small>{pending.length} awaiting review</small>
                      </span>
                      <span className="admin-quick-arrow">→</span>
                    </button>

                    <button type="button" onClick={() => setView('ads')}>
                      <span className="admin-quick-icon">▣</span>
                      <span>
                        <b>Manage advertising</b>
                        <small>{ads.filter(a => a.is_active).length} active campaigns</small>
                      </span>
                      <span className="admin-quick-arrow">→</span>
                    </button>

                    {mediaPermission && (
                      <button type="button" onClick={() => setView('media')}>
                        <span className="admin-quick-icon">▧</span>
                        <span>
                          <b>Browse media</b>
                          <small>Manage newsroom images</small>
                        </span>
                        <span className="admin-quick-arrow">→</span>
                      </button>
                    )}

                  </div>

                </section>

              </div>

            </div>

          </section>
        )}


        {/* EDITORIAL REVIEW — administrators and editors only */}
        {view === 'assignments' && <section className="admin-content"><PrimeTaskDesk isAdmin={isAdmin} role={role} currentUserId={session?.user?.id} articles={articles} /></section>}
        {view === 'editorial' && canReviewArticles && (
          <section className="admin-content">
            <EditorialWorkflow isAdmin={isAdmin} onEditDraft={openWebsiteDraftFromAutomation} />
          </section>
        )}



        {/* AUTOMATED NEWS WORKSPACE */}
        {view === 'automation' && isAdmin && (
          <section className="admin-content">
            <div className="admin-section-heading admin-page-heading">
              <div>
                <p className="admin-eyebrow">THE PRIME MEDIA · WORKSPACE</p>
                <h2>Automated News</h2>
                <p>News collection, editorial processing and automation.</p>
              </div>
            </div>
            <Suspense fallback={<div className="admin-panel" role="status">Loading automated newsroom…</div>}>
              <NewsAutomationManager onOpenWebsiteDraft={openWebsiteDraftFromAutomation} onRefreshArticles={loadArticles} />
            </Suspense>
          </section>
        )}
        {/* PRIVATE READER-TO-NEWSROOM MESSAGES */}
        {view === 'support' && ['admin', 'editor'].includes(role) && (
          <section className="admin-content">
            <Suspense fallback={<div className="admin-panel" role="status">Loading private reader messages…</div>}>
              <PrivateChatInbox onUnreadCount={setChatUnreadCount} />
            </Suspense>
          </section>
        )}

        {/* ARTICLES */}
        {view === 'articles' && (
          <section className="admin-content">

            <div className="admin-section-heading admin-page-heading">
              <div>
                <p className="admin-eyebrow">CONTENT WORKSPACE</p>
                <h2>{articleEditorOpen ? (editingRevisionId ? 'Revise published article' : (editingId ? 'Edit article' : 'Create article')) : 'Article management'}</h2>
                <p>
                  {articleEditorOpen
                    ? (editingRevisionId ? 'Edit a private revision. The live article remains unchanged until an authorised reviewer approves it.' : 'Prepare your story and save it as a draft. Editorial approval and publishing remain separate.')
                    : 'Browse, search and manage drafts, review submissions and published stories.'}
                </p>
              </div>

              <button
                type="button"
                className={`admin-button ${articleEditorOpen ? 'admin-light' : 'admin-primary'}`}
                onClick={articleEditorOpen ? closeArticleEditor : openNewArticle}
              >
                {articleEditorOpen ? '← Back to articles' : '＋ New article'}
              </button>
              {!articleEditorOpen && (
                <>
                  <label className="admin-button admin-light" style={{ cursor: 'pointer' }}>
                    {singleImportBusy ? 'Importing article…' : '＋ Upload article file'}
                    <input type="file" accept=".docx,.txt,.md,.html,.htm,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown,text/html" disabled={singleImportBusy || bulkImportBusy}
                      style={{ display: 'none' }}
                      onChange={event => { importSingleArticle(event.target.files?.[0]); event.target.value = '' }} />
                  </label>
                  <label className="admin-button admin-light" style={{ cursor: 'pointer' }}>
                    {bulkImportBusy ? 'Importing articles…' : '＋ Bulk upload ZIP'}
                    <input type="file" accept=".zip,application/zip" disabled={bulkImportBusy || singleImportBusy}
                      style={{ display: 'none' }}
                      onChange={event => { importBulkArticles(event.target.files?.[0]); event.target.value = '' }} />
                  </label>
                </>
              )}
            </div>

            {articleEditorOpen && (
            <section className="admin-panel admin-article-editor-panel">

              <div className="admin-panel-heading">
                <div>
                  <h3>{editingRevisionId ? 'Private published-article revision' : (editingId ? 'Edit article draft' : 'Write a new article')}</h3>
                  <p>{editingRevisionId ? 'Your changes are private. Submit them for independent review before they can replace the public version.' : 'Your work is saved as a draft. Publishing remains managed through Editorial Review.'}</p>
                </div>

                {editingId && (
                  <button type="button" className="admin-link-button" onClick={closeArticleEditor}>
                    Cancel edit
                  </button>
                )}
              </div>


              <form className="admin-form-grid" onSubmit={saveArticle}>

                <label className="admin-wide">
                  Headline *
                  <input
                    value={articleForm.title}
                    onChange={e => setArticleForm({ ...articleForm, title: e.target.value })}
                    required
                  />
                  <small style={{ color: String(articleForm.title ?? '').trim().length > 110 ? '#9a3412' : '#64748b' }}>
                    {String(articleForm.title ?? '').trim().length} characters
                    {String(articleForm.title ?? '').trim().length > 110
                      ? ' · Google News guidance recommends concise headlines of 110 characters or fewer.'
                      : ' · Keep the headline accurate and specific.'}
                  </small>
                </label>

                <label>
                  URL slug
                  <input
                    value={articleForm.slug}
                    onChange={e => setArticleForm({ ...articleForm, slug: e.target.value })}
                    placeholder="Generated from headline if blank"
                  />
                  <small style={{ color: duplicateSlug ? '#b91c1c' : '#64748b', overflowWrap: 'anywhere' }}>
                    {duplicateSlug ? 'This slug is already in use. ' : 'Article URL slug: '}
                    {articleSlugPreview || 'enter-a-headline'}
                  </small>
                </label>

                <label>
                  Category
                  <select
                    value={articleForm.category}
                    onChange={e => setArticleForm({ ...articleForm, category: e.target.value })}
                  >
                    {CATEGORIES.map(c => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>

                <label className="admin-wide">
                  Summary
                  <textarea
                    rows="3"
                    value={articleForm.summary}
                    onChange={e => setArticleForm({ ...articleForm, summary: e.target.value })}
                  />
                  <small style={{ color: '#64748b' }}>
                    {String(articleForm.summary ?? '').trim().length} characters · Short summaries are easier to scan on the homepage.
                  </small>
                </label>

                <label>
                  Search title (optional)
                  <input maxLength={100} value={articleForm.seo_title || ''} onChange={e => setArticleForm({ ...articleForm, seo_title: e.target.value })} placeholder="Uses the headline when blank" />
                </label>
                <label>
                  Search description (optional)
                  <textarea rows={2} maxLength={160} value={articleForm.seo_description || ''} onChange={e => setArticleForm({ ...articleForm, seo_description: e.target.value })} placeholder="Uses the article summary when blank" />
                </label>

                <section className="admin-wide" aria-label="Search and social preview" style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 16, background: '#f8fafc' }}>
                  <h4 style={{ margin: '0 0 5px' }}>Search &amp; social sharing preview</h4>
                  <p style={{ color: '#64748b', margin: '0 0 12px', fontSize: 13 }}>Preview uses your current headline, summary, and featured image. It does not change website metadata or publish the article.</p>
                  <div style={{ background: '#fff', borderRadius: 10, padding: 14, border: '1px solid #e2e8f0', overflowWrap: 'anywhere' }}>
                    <div style={{ color: '#065f46', fontSize: 12 }}>Article slug: /{articleSlugPreview || 'your-article-slug'}</div>
                    <div style={{ color: '#1a0dab', fontSize: 18, marginTop: 4 }}>{String(articleForm.title ?? '').trim() || 'Your article headline will appear here'}</div>
                    <p style={{ color: '#475569', fontSize: 14, margin: '6px 0 0' }}>{String(articleForm.summary ?? '').trim() || 'Add a summary to preview how your article could appear in search results.'}</p>
                  </div>
                  {String(articleForm.hero_image ?? '').trim() && <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 12 }}>
                    <img src={String(articleForm.hero_image ?? '').trim()} alt="Social card preview" style={{ width: 88, height: 64, objectFit: 'cover', borderRadius: 8 }} />
                    <span style={{ fontSize: 13, color: '#475569' }}>Featured image available for social previews once sharing metadata is configured on public article pages.</span>
                  </div>}
                  <div style={{ marginTop: 12, color: '#475569', fontSize: 13, display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                    <span>{String(articleForm.title ?? '').trim().length} headline characters {String(articleForm.title ?? '').trim().length > 60 ? '· Consider a shorter search title' : ''}</span>
                    <span>{String(articleForm.summary ?? '').trim().length} summary characters {String(articleForm.summary ?? '').trim().length > 160 ? '· Consider a shorter description' : ''}</span>
                    <span>{String(articleForm.hero_image ?? '').trim() ? '✓ Featured image added' : 'Featured image missing'}</span>
                  </div>
                </section>

                <div className="admin-wide">
                  <label htmlFor="newsroom-rich-text">Article body</label>
                  <RichTextEditor
                    key={editingId || 'new-article'}
                    value={articleForm.body}
                    onChange={body => setArticleForm(current => ({ ...current, body }))}
                    onUploadImage={uploadInlineArticleImage}
                    searchContext={`${articleForm.title || ''} ${articleForm.category || ''} ${articleForm.tags || ''}`.trim()}
                    disabled={busy}
                  />
                  <div role="status" aria-live="polite" style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 10, color: '#475569', fontSize: 13 }}>
                    <span><strong>{countArticleWords(articleForm.body).toLocaleString()}</strong> words</span>
                    <span><strong>{countArticleWords(articleForm.body) ? Math.max(1, Math.ceil(countArticleWords(articleForm.body) / 220)) : 0}</strong> min estimated reading time</span>
                    <span>{countArticleWords(articleForm.body) < 150 ? 'Short draft' : countArticleWords(articleForm.body) < 400 ? 'Brief article' : 'Long-form article'}</span>
                  </div>
                </div>

                <label>
                  Author name
                  <input
                    value={articleForm.author_name ?? ''}
                    onChange={e => setArticleForm({ ...articleForm, author_name: e.target.value })}
                  />
                </label>

                <label>
                  Video URL
                  <input
                    type="url"
                    value={articleForm.video_url ?? ''}
                    onChange={e => setArticleForm({ ...articleForm, video_url: e.target.value })}
                  />
                </label>

                <section className="admin-wide" style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 16 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                    <div>
                      <h4 style={{ margin: 0 }}>Featured image</h4>
                      <p style={{ color: '#64748b', margin: '5px 0 0', fontSize: 13 }}>
                        Select an existing, registered photograph from the Prime Media Library.
                      </p>
                    </div>
                    <button type="button" className="admin-button admin-primary"
                      onClick={() => setShowArticleMediaPicker(value => !value)} disabled={busy}>
                      {showArticleMediaPicker ? 'Close media library' : 'Choose from media library'}
                    </button>
                  </div>
                  {imagePreview && (
                    <div style={{ marginTop: 14 }}>
                      <img className="admin-image-preview" src={imagePreview}
                        alt={articleForm.hero_image_alt || 'Selected featured image'} />
                      <button type="button" className="admin-button admin-light" style={{ marginTop: 8 }}
                        onClick={() => { setArticleForm(current => ({ ...current, hero_image: '', hero_image_media_id: null, ...emptyPhoto })); setImagePreview('') }}>
                        Remove selected image
                      </button>
                    </div>
                  )}
                  {!imagePreview && <p style={{ color: '#b91c1c', fontSize: 13, marginTop: 12 }}>No featured image selected. Publication is blocked until an image is assigned.</p>}
                  {showArticleMediaPicker && (
                    <div style={{ marginTop: 16 }}>
                      <PrimeMediaLibrary disabled={busy} initialSearch={articleForm.title} selectLabel="Use for this article"
                        onSelect={photo => {
                          setArticleForm(current => ({ ...current, ...photo }))
                          setImagePreview(photo.hero_image || '')
                          setShowArticleMediaPicker(false)
                          notify('Featured image selected from the Prime Media Library.')
                        }} />
                    </div>
                  )}
                  <PrimeFeaturedPhoto key={editingId || "new"} id={editingId} form={articleForm}
                    setForm={setArticleForm} setPreview={setImagePreview} disabled={busy} />
                </section>

                <label>
                  Tags: topics, people and locations (comma-separated)
                  <input
                    value={articleForm.tags ?? ''}
                    onChange={e => setArticleForm({ ...articleForm, tags: e.target.value })}
                  />
                </label>

                <label>
                  Publication status
                  <input type="text" value={editingRevisionId ? 'Private revision — submit for editorial review' : 'Draft — use Editorial Review to publish'} readOnly />
                </label>

                <div className="admin-checkboxes admin-wide">
                  <label>
                    <input
                      type="checkbox"
                      checked={Boolean(articleForm.featured)}
                      onChange={e => setArticleForm({ ...articleForm, featured: e.target.checked })}
                    />
                    Feature on homepage
                  </label>

                  <label>
                    <input
                      type="checkbox"
                      checked={Boolean(articleForm.breaking)}
                      onChange={e => setArticleForm({ ...articleForm, breaking: e.target.checked })}
                    />
                    Breaking news
                  </label>
                </div>

                <div className="admin-wide" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="admin-button admin-light"
                    aria-expanded={showArticlePreview}
                    aria-controls="newsroom-article-preview"
                    onClick={() => setShowArticlePreview(current => !current)}
                  >
                    {showArticlePreview ? 'Hide article preview' : 'Preview article before saving'}
                  </button>

                  {showArticlePreview && (
                    <section
                      id="newsroom-article-preview"
                      aria-label="Article preview"
                      style={{ marginTop: 16, border: '1px solid #e2e8f0', borderRadius: 14, padding: 20, background: '#fff' }}
                    >
                      <p style={{ color: '#64748b', fontSize: 12, fontWeight: 700, letterSpacing: 1, margin: 0 }}>
                        PREVIEW ONLY — NOT PUBLISHED
                      </p>
                      <p style={{ color: '#64748b', margin: '12px 0 6px' }}>{articleForm.category || 'Uncategorised'} {articleForm.breaking ? ' · Breaking news' : ''}</p>
                      <h2 style={{ margin: '0 0 12px', overflowWrap: 'anywhere' }}>{String(articleForm.title ?? '').trim() || 'Untitled article'}</h2>
                      {String(articleForm.summary ?? '').trim() && <p style={{ fontWeight: 600, lineHeight: 1.6 }}>{String(articleForm.summary ?? '').trim()}</p>}
                      {String(articleForm.hero_image ?? '').trim() && (
                        <img
                          src={String(articleForm.hero_image ?? '').trim()}
                          alt={articleForm.hero_image_alt || String(articleForm.title ?? '').trim() || 'Article featured image'}
                          style={{ display: 'block', maxWidth: '100%', maxHeight: 360, objectFit: 'contain', borderRadius: 10, margin: '16px 0' }}
                          onError={event => { event.currentTarget.style.display = 'none' }}
                        />
                      )}
                      <p style={{ color: '#64748b', fontSize: 13 }}>
                        By {String(articleForm.author_name ?? '').trim() || resolvePublicByline(import.meta.env.VITE_PUBLIC_BYLINE)} · {countArticleWords(articleForm.body)} words
                      </p>
                      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.7 }}>
                        {articlePreviewText(articleForm.body) || 'Your article text will appear here.'}
                      </p>
                      <small style={{ color: '#64748b' }}>
                        Text-only preview. Embedded formatting, links, and videos are shown in the editor, not here.
                      </small>
                    </section>
                  )}
                </div>

                <div className="admin-form-actions admin-wide">
                  <button className="admin-button admin-primary" disabled={busy || duplicateSlug || !articleSlugPreview}>
                    {busy ? 'Saving…' : editingRevisionId ? 'Save private revision' : editingId ? 'Save changes' : 'Save article'}
                  </button>
                  {editingRevisionId && <button type="button" className="admin-button admin-success" disabled={busy || duplicateSlug || !articleSlugPreview} onClick={submitArticleRevision}>Submit revision for review</button>}
                  <button type="button" className="admin-button admin-light" onClick={resetArticleForm}>Clear</button>
                </div>

              </form>

            </section>
            )}

            {!articleEditorOpen && (
            <section className="admin-panel admin-article-list-panel">

              <div className="admin-panel-heading">
                <h3>All articles ({articles.length})</h3>
                <button
                  type="button"
                  className="admin-button admin-light"
                  onClick={() => loadArticles().then(() => notify('Article list refreshed.')).catch(error => notify(`Refresh failed: ${error.message}`, 'error'))}
                  disabled={loading}
                  title="Fetch the latest article records from Supabase"
                >
                  ↻ Refresh articles
                </button>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <input
                    className="admin-search"
                    type="search"
                    aria-label="Search articles"
                    placeholder="Search articles…"
                    value={articleSearch}
                    onChange={e => { setArticleSearch(e.target.value); setArticlePage(1) }}
                  />
                  <select
                    aria-label="Filter articles by status"
                    value={articleStatusFilter}
                    onChange={e => { setArticleStatusFilter(e.target.value); setArticlePage(1) }}
                    style={{ padding: '10px', borderRadius: 8, border: '1px solid #cbd5e1' }}
                  >
                    <option value="all">All statuses</option>
                    {[...new Set(articles.map(article => article.status).filter(Boolean))].sort().map(status => (
                      <option key={status} value={status}>{status}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter articles by category"
                    value={articleCategoryFilter}
                    onChange={e => { setArticleCategoryFilter(e.target.value); setArticlePage(1) }}
                    style={{ padding: '10px', borderRadius: 8, border: '1px solid #cbd5e1' }}
                  >
                    <option value="all">All categories</option>
                    {[...new Set(articles.map(article => article.category).filter(Boolean))].sort().map(category => (
                      <option key={category} value={category}>{category}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter articles by missing content"
                    value={articleContentFilter}
                    onChange={e => { setArticleContentFilter(e.target.value); setArticlePage(1) }}
                    style={{ padding: '10px', borderRadius: 8, border: '1px solid #cbd5e1' }}
                  >
                    <option value="all">All content</option>
                    <option value="missing-image">Missing hero image</option>
                    <option value="missing-summary">Missing summary</option>
                    <option value="missing-body">Missing article body</option>
                    <option value="missing-slug">Missing URL slug</option>
                  </select>
                  <select
                    aria-label="Sort articles"
                    value={articleSort}
                    onChange={e => { setArticleSort(e.target.value); setArticlePage(1) }}
                    style={{ padding: '10px', borderRadius: 8, border: '1px solid #cbd5e1' }}
                  >
                    <option value="newest">Newest first</option>
                    <option value="oldest">Oldest first</option>
                    <option value="title">Headline A–Z</option>
                    <option value="recently-published">Recently published</option>
                    <option value="recently-updated">Recently updated</option>
                    <option value="longest">Longest articles first</option>
                    <option value="shortest">Shortest articles first</option>
                  </select>
                  <button
                    type="button"
                    className="admin-button admin-light"
                    onClick={() => {
                      setArticleSearch('')
                      setArticleStatusFilter('all')
                      setArticleCategoryFilter('all')
                      setArticleContentFilter('all')
                      setArticleSort('newest')
                      setArticlePage(1)
                    }}
                    disabled={!articleSearch && articleStatusFilter === 'all' && articleCategoryFilter === 'all' && articleContentFilter === 'all' && articleSort === 'newest'}
                  >
                    Reset filters
                  </button>
                  {isAdmin && (
                    <button type="button" className="admin-button admin-light" onClick={exportArticlesCsv} disabled={!filteredArticles.length}>
                      Export CSV
                    </button>
                  )}
                </div>
              </div>

              {/* Part 16: quick status summary, using already-loaded records only. */}
              <div aria-label="Article status shortcuts" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, margin: '14px 0 18px' }}>
                {[
                  { label: 'All articles', status: 'all', count: articles.length },
                  ...[...new Set(articles.map(item => item.status).filter(Boolean))]
                    .sort()
                    .map(status => ({
                      label: status.replace(/_/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase()),
                      status,
                      count: articles.filter(item => item.status === status).length
                    }))
                ].map(item => (
                  <button
                    key={item.status}
                    type="button"
                    aria-pressed={articleStatusFilter === item.status}
                    onClick={() => {
                      setArticleStatusFilter(item.status)
                      setArticlePage(1)
                    }}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10,
                      padding: '10px 14px', borderRadius: 10,
                      border: articleStatusFilter === item.status ? '2px solid #6952e8' : '1px solid #cbd5e1',
                      background: articleStatusFilter === item.status ? '#f0edff' : '#ffffff',
                      color: '#334155', cursor: 'pointer', fontWeight: 600
                    }}
                  >
                    <span>{item.label}</span>
                    <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{item.count}</strong>
                  </button>
                ))}
              </div>

              <p style={{ margin: '8px 0 16px', color: '#64748b', fontSize: 13 }}>
                Showing {filteredArticles.length ? (currentArticlePage - 1) * articlesPerPage + 1 : 0}–{Math.min(currentArticlePage * articlesPerPage, filteredArticles.length)} of {filteredArticles.length} matching articles ({articles.length} total)
              </p>

              {filteredArticles.length === 0 ? (
                <EmptyState title="No matching articles" detail="Try another search term." />
              ) : (
                <div className="admin-table-wrap">
                  <table className="admin-table admin-articles-table">
                    <colgroup>
                      <col className="admin-col-headline" />
                      <col className="admin-col-category" />
                      <col className="admin-col-status" />
                      <col className="admin-col-length" />
                      <col className="admin-col-modified" />
                      <col className="admin-col-author" />
                      <col className="admin-col-actions" />
                    </colgroup>
                    <thead>
                      <tr>
                        <th>Headline</th>
                        <th>Category</th>
                        <th>Status</th>
                        <th>Length / reading time</th>
                        <th>Last modified</th>
                        <th>Author</th>
                        <th>Actions</th>
                      </tr>
                    </thead>

                    <tbody>
                      {visibleArticles.map(a => (
                        <tr key={a.id}>
                          <td className="admin-article-headline-cell">
                            <div className="admin-article-headline-copy">
                              <b title={a.title || 'Untitled article'}>{a.title || 'Untitled article'}</b>
                              <small title={a.slug || 'No URL slug'}>{a.slug ? `/${a.slug}` : 'Slug not set'}</small>
                            </div>
                          </td>

                          <td className="admin-article-category">{a.category || '—'}</td>

                          <td className="admin-article-status"><StatusBadge value={a.status} />{a.status === 'published' && a.is_public === false && <small className="admin-visibility-hidden">Hidden from public</small>}</td>

                          <td className="admin-article-length">
                            <div className="admin-article-metrics">
                              <strong>{countArticleWords(a.body).toLocaleString()} words</strong>
                              <small>{countArticleWords(a.body) === 0 ? 'No text yet' : `${Math.max(1, Math.ceil(countArticleWords(a.body) / 200))} min read`}</small>
                            </div>
                          </td>

                          <td className="admin-article-modified" title={a.updated_at ? 'Last recorded update' : 'Creation date (update timestamp unavailable)'}>
                            {dateLabel(a.updated_at || a.created_at)}
                          </td>

                          <td className="admin-article-author">{a.author_name || '—'}</td>

                          <td className="admin-article-actions-cell">
                            <div className="admin-row-action-stack">
                              {a.status === 'published' && canEditArticles && (
                                <button type="button" className="admin-small-button admin-edit-draft" onClick={() => startPublishedArticleRevision(a)} disabled={busy} aria-label={`Create editorial revision for ${a.title || 'Untitled article'}`}>
                                  Edit revision
                                </button>
                              )}
                              {a.status === 'draft' && (
                                <button
                                  type="button"
                                  className="admin-small-button admin-edit-draft"
                                  onClick={() => editArticle(a)}
                                  disabled={busy}
                                  aria-label={`Edit draft: ${a.title || 'Untitled article'}`}
                                >
                                  Edit draft
                                </button>
                              )}

                              <details className="admin-row-more">
                                <summary aria-label={`More actions for ${a.title || 'Untitled article'}`}>More actions</summary>
                                <div className="admin-row-more-menu">
                                  <button
                                    type="button"
                                    onClick={() => setDetailsArticleId(current => current === a.id ? null : a.id)}
                                  >
                                    {detailsArticleId === a.id ? 'Hide details' : 'View details'}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => copyArticleSummary(a)}
                                    title="Copy headline, category, status, slug, author and summary"
                                  >
                                    Copy details
                                  </button>

                                  {a.status === 'published' && canPublishArticles && (
                                    <button type="button" className={a.is_public === false ? 'admin-menu-success' : 'admin-menu-danger'} onClick={() => setArticlePublicVisibility(a, a.is_public === false)} disabled={busy}>
                                      {a.is_public === false ? 'Show on public website' : 'Hide from public website'}
                                    </button>
                                  )}
                                  {isAdmin && a.status === 'published' && (
                                    <button type="button" className="admin-menu-danger" onClick={() => unpublishArticle(a)} disabled={busy}>
                                      Unpublish article
                                    </button>
                                  )}

                                  {isAdmin && a.status === 'published' && a.breaking && (
                                    <button
                                      type="button"
                                      className={a.is_live ? 'admin-menu-danger' : 'admin-menu-success'}
                                      disabled={busy}
                                      onClick={() => toggleBreakingLive(a)}
                                      aria-label={`${a.is_live ? 'End' : 'Start'} LIVE breaking coverage for ${a.title}`}
                                    >
                                      {a.is_live ? 'End LIVE coverage' : 'Start LIVE coverage'}
                                    </button>
                                  )}

                                  {a.status === 'draft' && (
                                    <button type="button" className="admin-menu-success" onClick={() => submitArticleForReview(a)} disabled={busy}>
                                      Submit for review
                                    </button>
                                  )}

                                  {canReviewArticles && (
                                    <button type="button" onClick={() => setView('editorial')}>
                                      Open Editorial Review
                                    </button>
                                  )}

                                  {isAdmin && a.status === 'draft' && (
                                    <button type="button" className="admin-menu-danger" onClick={() => deleteArticle(a)} disabled={busy}>
                                      Delete draft
                                    </button>
                                  )}
                                </div>
                              </details>

                              {a.status === 'published' && a.breaking && (
                                <span className={`admin-live-indicator ${a.is_live ? 'is-live' : ''}`} role="status">
                                  {a.is_live ? 'LIVE' : 'Breaking'}
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {filteredArticles.length > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginTop: 16 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    Rows per page
                    <select
                      value={articlesPerPage}
                      aria-label="Articles per page"
                      onChange={e => { setArticlesPerPage(Number(e.target.value)); setArticlePage(1) }}
                      style={{ padding: 8, borderRadius: 8, border: '1px solid #cbd5e1' }}
                    >
                      <option value={10}>10</option>
                      <option value={20}>20</option>
                      <option value={50}>50</option>
                    </select>
                  </label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button type="button" className="admin-button admin-light" disabled={currentArticlePage <= 1} onClick={() => setArticlePage(p => Math.max(1, p - 1))}>Previous</button>
                    <span aria-live="polite">Page {currentArticlePage} of {articlePageCount}</span>
                    <button type="button" className="admin-button admin-light" disabled={currentArticlePage >= articlePageCount} onClick={() => setArticlePage(p => Math.min(articlePageCount, p + 1))}>Next</button>
                  </div>
                </div>
              )}

              {detailsArticleId && (() => {
                const selected = articles.find(item => item.id === detailsArticleId)
                if (!selected) return null
                return (
                  <section className="admin-panel" style={{ marginTop: 16, padding: 20 }} aria-label="Article details">
                    <div className="admin-panel-heading">
                      <h3>Article details</h3>
                      <button className="admin-button admin-light" type="button" onClick={() => setDetailsArticleId(null)}>Close</button>
                    </div>
                    <h4>{selected.title}</h4>
                    <p><strong>Status:</strong> {selected.status} · <strong>Visibility:</strong> {selected.is_public === false ? 'Hidden from public' : 'Public'} · <strong>Category:</strong> {selected.category || '—'}</p>
                    <p><strong>Author:</strong> {selected.author_name || '—'}</p>
                    <p><strong>Created:</strong> {dateLabel(selected.created_at)} · <strong>Published:</strong> {dateLabel(selected.published_at)}</p>
                    <p><strong>Slug:</strong> {selected.slug || '—'}</p>
                    <p><strong>Summary:</strong> {selected.summary || 'No summary provided.'}</p>
                    {selected.hero_image && <img src={selected.hero_image} alt="Article featured image" style={{ width: '100%', maxWidth: 400, borderRadius: 10 }} />}
                    {selected.video_url && <p><strong>Video URL:</strong> <a href={selected.video_url} target="_blank" rel="noreferrer">Open video</a></p>}
                    <div style={{ maxHeight: 300, overflow: 'auto', padding: 12, border: '1px solid #e2e8f0', borderRadius: 8, whiteSpace: 'pre-wrap' }}>
                      {String(selected.body || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').trim() || 'No article body.'}
                    </div>
                  </section>
                )
              })()}

            </section>
            )}

          </section>
        )}


        {/* PUBLISHED ARTICLE REVISIONS */}
        {view === 'revisions' && canReviewArticles && (
          <section className="admin-content">
            <div className="admin-section-heading admin-page-heading">
              <div><p className="admin-eyebrow">EDITORIAL CONTROL</p><h2>Published article revisions</h2><p>Review proposed changes to live articles. The current public version remains unchanged until approval.</p></div>
              <button type="button" className="admin-button admin-light" onClick={() => loadArticleRevisions().catch(error => notify(error.message,'error'))} disabled={revisionLoading}>↻ Refresh revisions</button>
            </div>
            {revisionLoading ? <EmptyState title="Loading revisions" detail="Retrieving submitted article revisions…" /> : revisionItems.length === 0 ? <EmptyState title="No revisions awaiting review" detail="When an editor submits changes to a published article, the revision will appear here." /> : (
              <div className="admin-revision-list">
                {revisionItems.map(item => (
                  <article className="admin-panel admin-revision-card" key={item.id}>
                    <div className="admin-panel-heading"><div><span className="admin-revision-status">SUBMITTED REVISION</span><h3>{item.article_title || 'Published article'}</h3><p>Submitted {dateLabel(item.submitted_at)} · Article ID {item.article_id}</p></div><StatusBadge value={item.status} /></div>
                    <div className="admin-revision-diff"><div><strong>Proposed headline</strong><p>{item.content?.title || '—'}</p></div><div><strong>Proposed summary</strong><p>{item.content?.summary || '—'}</p></div><div><strong>Proposed article text</strong><p>{articlePreviewText(item.content?.body || '').slice(0,700) || '—'}</p></div></div>
                    <label className="admin-revision-note">Review note<textarea rows={3} value={revisionNotes[item.id] || ''} onChange={event => setRevisionNotes(current => ({ ...current, [item.id]: event.target.value }))} placeholder="Explain the decision or requested changes…" /></label>
                    <div className="admin-actions"><button type="button" className="admin-small-button admin-red" disabled={busy || !canApproveArticleRevisions} onClick={() => reviewPublishedRevision(item,'approved')}>Approve and apply revision</button><button type="button" className="admin-small-button" disabled={busy || (revisionNotes[item.id] || '').trim().length < 10} onClick={() => reviewPublishedRevision(item,'changes_requested')}>Return for changes</button></div>
                    {!canApproveArticleRevisions && <p className="admin-muted">Your account can review revisions but does not have approval permission.</p>}
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {/* COMMENTS */}
        {view === 'comments' && isAdmin && (
          <section className="admin-content">

            <div className="admin-section-heading admin-page-heading">
              <div>
                <p className="admin-eyebrow">COMMUNITY WORKSPACE</p>
                <h2>Comments and replies</h2>
                <p>Comment moderation is restricted to Admin accounts by the current Supabase row-level security policies.</p>
              </div>

              <button
                className="admin-button admin-light"
                onClick={() => loadComments().catch(e => notify(e.message, 'error'))}
              >
                ↻ Refresh
              </button>
            </div>


            <div className="admin-stats-grid admin-four">
              <StatCard label="Pending" value={pending.length} />
              <StatCard label="Approved" value={approved.length} />
              <StatCard label="Rejected" value={rejected.length} />
              <StatCard label="Replies" value={replies.length} />
            </div>


            <section className="admin-panel">

              <div className="admin-filter-row">

                <div className="admin-tabs">
                  {[
                    ['pending', `Pending (${pending.length})`],
                    ['approved', `Approved (${approved.length})`],
                    ['rejected', `Rejected (${rejected.length})`],
                    ['replies', `Replies (${replies.length})`],
                    ['all', 'All']
                  ].map(([v, label]) => (
                    <button
                      key={v}
                      className={commentFilter === v ? 'active' : ''}
                      onClick={() => setCommentFilter(v)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <input
                  className="admin-search"
                  placeholder="Search comments…"
                  value={commentSearch}
                  onChange={e => setCommentSearch(e.target.value)}
                />

              </div>


              {filteredComments.length === 0 ? (
                <EmptyState title="No comments found" detail="No records match this filter." />
              ) : (
                <div className="admin-comment-list">
                  {filteredComments.map(c => {
                    const parent = c.parent_id != null ? getParentComment(c.parent_id) : null

                    return (
                      <article className="admin-comment-card" key={c.id}>

                        <div className="admin-comment-head">
                          <div>
                            <b>{c.author_name || 'Anonymous reader'}</b>
                            <small>
                              {c.parent_id != null ? 'Reply' : 'Comment'}
                              {' · '}
                              {dateLabel(c.created_at)}
                            </small>
                          </div>

                          <StatusBadge value={c.status} />
                        </div>

                        <p className="admin-muted">Article: {getArticleTitle(c.article_id)}</p>

                        {parent && (
                          <blockquote>
                            Reply to <b>{parent.author_name}</b>: {parent.comment}
                          </blockquote>
                        )}

                        <p>{c.comment}</p>

                        <div className="admin-actions">
                          {canReviewArticles && c.status === 'approved' && (
                            <button className="admin-small-button" type="button" onClick={() => { setOfficialReplyTarget(officialReplyTarget === c.id ? null : c.id); setOfficialReplyDraft('') }} disabled={busy}>
                              {officialReplyTarget === c.id ? 'Cancel official reply' : 'Reply as Prime Media'}
                            </button>
                          )}
                          {c.status !== 'approved' && (
                            <button
                              className="admin-small-button admin-green"
                              onClick={() => moderateComment(c, 'approved')}
                              disabled={busy}
                            >
                              Approve
                            </button>
                          )}

                          {c.status !== 'rejected' && (
                            <button
                              className="admin-small-button"
                              onClick={() => moderateComment(c, 'rejected')}
                              disabled={busy}
                            >
                              Reject
                            </button>
                          )}

                          <button
                            className="admin-small-button admin-red"
                            onClick={() => deleteComment(c)}
                            disabled={busy}
                          >
                            Delete
                          </button>
                        </div>
                        {officialReplyTarget === c.id && (
                          <form className="admin-official-reply-form" onSubmit={event => { event.preventDefault(); submitOfficialCommentReply(c) }}>
                            <strong>Official response · THE PRIME MEDIA</strong>
                            <textarea value={officialReplyDraft} onChange={event => setOfficialReplyDraft(event.target.value)} minLength={3} maxLength={2000} rows={3} required placeholder="Write a clear, professional response on behalf of the newsroom…" />
                            <small>The public sees the publication identity, not your staff login or email.</small>
                            <button type="submit" className="admin-button admin-primary" disabled={busy || officialReplyDraft.trim().length < 3}>Publish official reply</button>
                          </form>
                        )}

                      </article>
                    )
                  })}
                </div>
              )}

            </section>

          </section>
        )}


        {/* ADVERTISING */}
        

{/* ADVERTISING */}
{view === 'ads' && isAdmin && (
  <section className="admin-content">
    <AdvertisingManager />
  </section>
)}



        {/* HISTORICAL PUBLISHED-ARTICLE IMAGE RECOVERY */}
        {view === 'historical-images' && mediaPermission && (
          <Suspense fallback={<section className="admin-content"><p>Loading historical image recovery…</p></section>}>
            <HistoricalImageRecovery />
          </Suspense>
        )}

        {/* MEDIA LIBRARY */}
        {view === 'media' && mediaPermission && (
          <section className="admin-content">

            <div className="admin-section-heading admin-page-heading">
              <div>
                <p className="admin-eyebrow">ASSET WORKSPACE</p>
                <h2>Media library</h2>
                <p>Images stored in the Supabase bucket: {MEDIA_BUCKET}.</p>
              </div>
            </div>


            <section className="admin-panel">
              <PrimeMediaLibrary disabled={busy} />
              <h3>Upload image</h3>

              <p className="admin-muted">PNG, JPG or WebP. Maximum size: 5 MB.</p>

              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={busy}
                onChange={e => {
                  uploadArticleImage(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
            </section>


            <section className="admin-panel">

              <div className="admin-panel-heading">
                <h3>Stored images ({media.length})</h3>

                <input
                  className="admin-search"
                  placeholder="Search images…"
                  value={mediaSearch}
                  onChange={e => setMediaSearch(e.target.value)}
                />
              </div>

              {filteredMedia.length === 0 ? (
                <EmptyState
                  title="No images found"
                  detail="Upload an image or check that the news-images bucket exists."
                />
              ) : (
                <div className="admin-media-grid">
                  {filteredMedia.map(file => (
                    <article className="admin-media-card" key={file.id || file.name}>

                      <img src={mediaUrl(file.name)} alt={file.name} loading="lazy" />

                      <div>
                        <b>{file.name}</b>

                        <div className="admin-actions">
                          <button
                            className="admin-small-button"
                            onClick={() =>
                              navigator.clipboard
                                ?.writeText(mediaUrl(file.name))
                                .then(() => notify('Image URL copied.'))
                                .catch(() => notify('Could not copy URL.', 'error'))
                            }
                          >
                            Copy URL
                          </button>

                          <button
                            className="admin-small-button admin-red"
                            onClick={() => deleteMedia(file)}
                            disabled={busy}
                          >
                            Delete
                          </button>
                        </div>
                      </div>

                    </article>
                  ))}
                </div>
              )}

            </section>

          </section>
        )}


        {/* ADMIN SETTINGS */}
        {view === 'settings' && isAdmin && (
          <section className="admin-content">
            <div className="admin-section-heading admin-page-heading" style={{ marginBottom: 20 }}>
              <div>
                <p className="admin-eyebrow">THE PRIME MEDIA · ADMINISTRATION</p>
                <h2>Settings</h2>
                <p>Administrator settings access. Manage how stories are presented, how news is collected, and who can access the newsroom.</p>
              </div>
            </div>

            <div
              role="tablist"
              aria-label="Administration settings"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                gap: 12,
                marginBottom: 24
              }}
            >
              {[
                { key: 'animation', title: 'Breaking News', detail: 'Animation and alert effects', icon: '⚡' },
                { key: 'navigation', title: 'Header & Footer', detail: 'Website navigation and public footer', icon: '⌂' },
                { key: 'staff', title: 'Staff Permissions', detail: 'Roles and newsroom access', icon: '♙' }
              ].map(item => {
                const selected = settingsTab === item.key
                return (
                  <button
                    key={item.key}
                    id={`admin-settings-tab-${item.key}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-controls={`admin-settings-panel-${item.key}`}
                    onClick={() => setSettingsTab(item.key)}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '18px 20px',
                      borderRadius: 14,
                      border: selected ? '2px solid #6952e8' : '1px solid #e2e8f0',
                      background: selected ? '#f5f3ff' : '#fff',
                      color: '#18233b',
                      cursor: 'pointer',
                      textAlign: 'left',
                      boxShadow: selected ? '0 4px 14px rgba(105,82,232,.08)' : 'none',
                      transition: 'background .15s ease, border-color .15s ease'
                    }}
                  >
                    <span aria-hidden="true" style={{
                      width: 40,
                      height: 40,
                      borderRadius: 12,
                      display: 'grid',
                      placeItems: 'center',
                      flexShrink: 0,
                      fontSize: 21,
                      background: selected ? '#e7e1ff' : '#f1f5f9',
                      color: selected ? '#5942ce' : '#475569'
                    }}>{item.icon}</span>
                    <span style={{ display: 'grid', gap: 4, minWidth: 0 }}>
                      <strong style={{ fontSize: 15 }}>{item.title}</strong>
                      <small style={{ fontSize: 12, lineHeight: 1.4, color: '#64748b' }}>{item.detail}</small>
                    </span>
                  </button>
                )
              })}
            </div>

            {settingsTab === 'animation' && (
              <div id="admin-settings-panel-animation" role="tabpanel" aria-labelledby="admin-settings-tab-animation">
                <section className="admin-panel" aria-labelledby="breaking-animation-heading" style={{ padding: 28, marginBottom: 24, borderRadius: 16 }}>
                  <div className="admin-panel-heading" style={{ marginBottom: 22 }}>
                    <div>
                      <h3 id="breaking-animation-heading">Breaking News appearance</h3>
                      <p>Control how breaking stories and LIVE updates appear to readers.</p>
                    </div>
                  </div>

                  {breakingAnimationMessage && (
                    <p
                      role="status"
                      style={{
                        padding: '12px 14px',
                        borderRadius: 10,
                        marginBottom: 20,
                        color: /failed|could not/i.test(breakingAnimationMessage) ? '#991b1b' : '#166534',
                        background: /failed|could not/i.test(breakingAnimationMessage) ? '#fef2f2' : '#f0fdf4'
                      }}
                    >{breakingAnimationMessage}</p>
                  )}

                  {breakingAnimationLoading ? (
                    <p role="status">Loading animation settings…</p>
                  ) : (
                    <form onSubmit={saveBreakingAnimation} style={{ display: 'grid', gap: 20 }}>
                      <div style={{
                        border: '1px solid #e2e8f0', borderRadius: 12, padding: '18px 20px',
                        background: '#f8fafc', display: 'flex', justifyContent: 'space-between',
                        alignItems: 'center', flexWrap: 'wrap', gap: 14
                      }}>
                        <div>
                          <strong style={{ display: 'block', marginBottom: 4 }}>Enable Breaking News animation</strong>
                          <small style={{ color: '#64748b' }}>Turn motion effects on or off for the public banner.</small>
                        </div>
                        <input
                          type="checkbox"
                          aria-label="Enable Breaking News animation"
                          checked={Boolean(breakingAnimation.animation_enabled)}
                          onChange={e => updateBreakingAnimation('animation_enabled', e.target.checked)}
                        />
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(245px, 1fr))', gap: 18 }}>
                        <label style={{ display: 'grid', gap: 9 }}>
                          <strong>Animation style</strong>
                          <select
                            className="admin-input"
                            style={{ width: '100%', padding: '12px 14px' }}
                            value={breakingAnimation.animation_style}
                            onChange={e => updateBreakingAnimation('animation_style', e.target.value)}
                          >
                            <option value="pulse">Pulsing LIVE indicator</option>
                            <option value="flash">Flashing alert</option>
                            <option value="glow">Soft glow</option>
                            <option value="none">Static, no animation</option>
                          </select>
                        </label>
                        <label style={{ display: 'grid', gap: 9 }}>
                          <strong>Animation speed: {breakingAnimation.animation_speed} / 10</strong>
                          <input
                            type="range" min="1" max="10" step="1"
                            value={breakingAnimation.animation_speed}
                            onChange={e => updateBreakingAnimation('animation_speed', Number(e.target.value))}
                            aria-label="Breaking News animation speed"
                            style={{ width: '100%', marginTop: 12 }}
                          />
                        </label>
                      </div>

                      <fieldset style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: '16px 20px', margin: 0 }}>
                        <legend style={{ fontWeight: 700, padding: '0 6px' }}>Additional effects</legend>
                        <div style={{ display: 'grid', gap: 15, marginTop: 8 }}>
                          {[
                            ['ticker_enabled', 'Move breaking-news headlines'],
                            ['sparks_enabled', 'Show light and spark effects'],
                            ['sound_enabled', 'Allow optional alert sound']
                          ].map(([field, label]) => (
                            <label
                              key={field}
                              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}
                            >
                              <span>{label}</span>
                              <input
                                type="checkbox"
                                checked={Boolean(breakingAnimation[field])}
                                onChange={e => updateBreakingAnimation(field, e.target.checked)}
                              />
                            </label>
                          ))}
                        </div>
                      </fieldset>

                      <p style={{ fontSize: 13, color: '#64748b', margin: 0, lineHeight: 1.6 }}>
                        Alert sound is off by default and requires a visitor interaction.
                        Reduced-motion preferences are respected on the public website.
                      </p>

                      <div style={{
                        display: 'flex', alignItems: 'center', gap: 16,
                        justifyContent: 'flex-start', flexWrap: 'wrap', paddingTop: 4
                      }}>
                        <button
                          className="admin-button admin-primary"
                          type="submit"
                          disabled={breakingAnimationSaving || breakingAnimationLoading || !breakingAnimationDirty}
                        >
                          {breakingAnimationSaving ? 'Saving…' : 'Save animation settings'}
                        </button>
                        {breakingAnimationDirty && <small style={{ color: '#92400e' }}>You have unsaved changes</small>}
                      </div>
                    </form>
                  )}
                </section>
              </div>
            )}

            {settingsTab === 'navigation' && (
              <div id="admin-settings-panel-navigation" role="tabpanel" aria-labelledby="admin-settings-tab-navigation">
                <PublicSiteNavigationSettings isAdmin={isAdmin} />
              </div>
            )}
            {settingsTab === 'staff' && (
              <div id="admin-settings-panel-staff" role="tabpanel" aria-labelledby="admin-settings-tab-staff">
                <StaffPermissions currentUserId={session.user.id} canManage={isAdmin} isAdmin={isAdmin} />
              </div>
            )}
          </section>
        )}


        {view === 'revenue' && isAdmin && (
          <section className="admin-content">
            <div className="admin-section-heading admin-page-heading">
              <div>
                <p className="admin-eyebrow">COMMERCIAL OPERATIONS</p>
                <h2>Revenue & advertisers</h2>
                <p>Manage advertiser records, commercial bookings, verified receipts and sponsored-story disclosures.</p>
              </div>
            </div>
            <AdvertisingRevenueManager />
          </section>
        )}

        {view === 'newsletter' && isAdmin && (
          <section className="admin-content">
            <div className="admin-section-heading admin-page-heading">
              <div>
                <p className="admin-eyebrow">READER RELATIONSHIPS</p>
                <h2>Newsletter & audience</h2>
                <p>Manage confirmed subscriptions, reader preferences and newsletter campaigns.</p>
              </div>
            </div>
            <NewsletterManager currentUserId={session?.user?.id} />
          </section>
        )}

        {/* GRANULAR STAFF PERMISSIONS — Admin or explicitly delegated Subadmin */}
        {view === 'staff-permissions' && canManageStaffPermissions && (
          <section className="admin-content">
            <div className="admin-section-heading admin-page-heading">
              <div>
                <p className="admin-eyebrow">ACCESS CONTROL</p>
                <h2>Staff permissions</h2>
                <p>Manage article capabilities and delegated newsroom responsibilities.</p>
              </div>
            </div>
            <StaffPermissions currentUserId={session.user.id} canManage={canManageStaffPermissions} isAdmin={isAdmin} />
          </section>
        )}

        {/* STAFF AND USERS */}
        {view === 'users' && isAdmin && (
          <section className="admin-content">

            <div className="admin-section-heading admin-page-heading">
              <div>
                <p className="admin-eyebrow">ACCESS WORKSPACE</p>
                <h2>Staff and users</h2>
                <p>Administrator-only account and role management.</p>
              </div>
            </div>


            <div className="admin-overview-grid">

              <section className="admin-panel">

                <h3>Invite newsroom staff</h3>

                <p className="admin-muted">
                  Send a secure email invitation. The staff member creates their own password.
                  Administrator access is verified by the protected Supabase Edge Function.
                </p>

                <form className="admin-form-stack" onSubmit={createStaff}>
                  <label>
                    Display name (optional for new accounts)
                    <input type="text" value={staffInviteName} maxLength={100}
                      onChange={e => setStaffInviteName(e.target.value)} placeholder="Staff member's name" />
                  </label>

                  <label>
                    Email
                    <input
                      type="email"
                      value={staffEmail}
                      onChange={e => setStaffEmail(e.target.value)}
                      required
                    />
                  </label>

                  <label>
                    Role
                    <select value={staffRole} onChange={e => setStaffRole(e.target.value)}>
                      <option value="writer">Writer</option>
                      <option value="editor">Editor</option>
                      <option value="subadmin">Subadmin</option>
                    </select>
                  </label>

                  <button className="admin-button admin-primary" disabled={busy}>
                    {busy ? 'Sending invitation…' : 'Send staff invitation'}
                  </button>

                </form>

              </section>


              <section className="admin-panel">

                <h3>Team summary</h3>

                <div className="admin-mini-stats">
                  <div><b>{profiles.length}</b><small>Profiles</small></div>
                  <div><b>{profiles.filter(p => p.role === 'admin').length}</b><small>Admins</small></div>
                  <div><b>{profiles.filter(p => p.role === 'writer').length}</b><small>Writers</small></div>
                  <div><b>{profiles.filter(p => p.role === 'editor').length}</b><small>Editors</small></div>
                  <div><b>{profiles.filter(p => p.role === 'subadmin').length}</b><small>Subadmins</small></div>
                </div>

              </section>

            </div>


            <section className="admin-panel">

              <div className="admin-panel-heading">
                <h3>Team directory</h3>

                <button
                  className="admin-link-button"
                  disabled={staffStatusesLoading || busy}
                  onClick={() => loadProfiles().catch(e => notify(e.message, 'error'))}
                >
                  {staffStatusesLoading ? 'Checking…' : 'Refresh'}
                </button>
              </div>

              <p className="admin-muted">
                Names and email verification are separate from database account restrictions. Active means no stored restriction; it does not confirm an email or a successful sign-in. New invitations stay paused until accepted. Existing accounts retain their current access until they accept a new invitation.
              </p>

              {staffStatusesError && (
                <p role="alert" style={{ color: '#b91c1c' }}>
                  Staff statuses could not be verified: {staffStatusesError}. Restriction actions are disabled.
                </p>
              )}

              {staffNameEditor && (
                <form className="admin-staff-name-editor" onSubmit={saveStaffDisplayName}>
                  <label>Display name for {staffNameEditor.email}
                    <input autoFocus required maxLength={100} value={staffNameDraft}
                      onChange={e => setStaffNameDraft(e.target.value)} disabled={busy} />
                  </label>
                  <div className="admin-staff-actions">
                    <button className="admin-small-button admin-green" disabled={busy || !staffStatusesLoaded}>Save name</button>
                    <button className="admin-small-button" type="button" disabled={busy}
                      onClick={() => { setStaffNameEditor(null); setStaffNameDraft('') }}>Cancel</button>
                  </div>
                  <small>Display name only. This does not change the account email, role or public article attribution.</small>
                </form>
              )}
              {profiles.length === 0 ? (
                <EmptyState
                  title="No profiles found"
                  detail="Check the profiles table and its SELECT policy."
                />
              ) : (
                <div className="admin-table-wrap admin-staff-directory">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>Staff member</th>
                        <th>Email</th>
                        <th>Role</th>
                        <th>Email verification</th>
                        <th>Account status</th>
                        <th>Change role</th>
                        <th>Account controls</th>
                      </tr>
                    </thead>

                    <tbody>
                      {profiles.map(p => (
                        <tr key={p.id}>
                          <td className="admin-staff-name-cell">
                            <strong>{p.account_kind === 'anonymous' ? 'Anonymous account' : p.account_kind === 'phone_only' ? 'Phone-only account' : p.account_kind === 'no_email' ? 'Incomplete account' : p.display_name || (p.has_auth_user ? 'Name not set' : 'Unlinked profile')}</strong>
                            {p.account_kind === 'email' && p.has_auth_user && (
                              <button type="button" className="admin-link-button admin-staff-edit-name"
                                disabled={busy || !staffStatusesLoaded}
                                onClick={() => { setStaffNameEditor(p); setStaffNameDraft(p.display_name || '') }}>
                                {p.display_name ? 'Edit name' : 'Set name'}
                              </button>
                            )}
                          </td>
                          <td className="admin-staff-email">{p.email || (p.has_auth_user ? 'Email unavailable' : 'No Auth account')}</td>

                          <td><StatusBadge value={p.role} /></td>

                          <td>
                            {!p.has_auth_user ? 'No Auth account' : !p.email ? 'No email' : p.email_verified ? 'Verified' : 'Pending verification'}
                          </td>

                          <td>
                            {p.role === 'admin' ? (
                              <span>Protected</span>
                            ) : !p.has_auth_user ? (
                              <span title="This profile has no linked Supabase Auth account. Use a controlled invitation before enabling account controls.">Unlinked profile</span>
                            ) : staffStatusesLoaded && staffStatusChanges[p.id] ? (
                              <div className="admin-staff-status">
                                <StatusBadge value={staffStatusChanges[p.id]} />
                                {p.initial_invitation_status && p.initial_invitation_status !== 'accepted' && <small>Invitation: {p.initial_invitation_status}</small>}
                                {p.restriction_sync === false && <small className="admin-staff-sync-warning">Auth out of sync — retry action</small>}
                              </div>
                            ) : (
                              <span title="Account restriction status has not been confirmed by the backend.">
                                {staffStatusesLoading ? 'Checking…' : 'Status unavailable'}
                              </span>
                            )}
                          </td>

                          <td>
                            {p.role === 'admin' ? 'Protected' : (
                              <select
                                value={p.role || 'writer'}
                                disabled={busy || !staffStatusesLoaded || !p.has_auth_user || p.account_kind !== 'email' || !p.email_verified || !p.can_reactivate}
                                onChange={e => changeStaffRole(p, e.target.value)}
                                aria-label={`Change role for ${p.email || p.display_name || 'unlinked profile'}`}
                              >
                                <option value="writer">Writer</option>
                                <option value="editor">Editor</option>
                                <option value="subadmin">Subadmin</option>
                              </select>
                            )}
                          </td>

                          <td>
                            {p.role === 'admin' ? 'Protected' : (
                              <div className="admin-staff-actions">
                                <button className="admin-small-button" type="button"
                                  disabled={busy || !p.has_auth_user || !staffStatusesLoaded || !staffStatusChanges[p.id] || (staffStatusChanges[p.id] === 'paused' && p.restriction_sync !== false)}
                                  onClick={() => manageStaffStatus(p, 'paused')}>Pause</button>
                                <button className="admin-small-button admin-red" type="button"
                                  disabled={busy || !p.has_auth_user || !staffStatusesLoaded || !staffStatusChanges[p.id] || (staffStatusChanges[p.id] === 'banned' && p.restriction_sync !== false)}
                                  onClick={() => manageStaffStatus(p, 'banned')}>Ban</button>
                                <button className="admin-small-button admin-green" type="button"
                                  disabled={busy || !p.has_auth_user || !staffStatusesLoaded || !staffStatusChanges[p.id] || !p.can_reactivate || (staffStatusChanges[p.id] === 'active' && p.restriction_sync !== false)}
                                  title={!p.can_reactivate ? 'Verified email and completed first-time invitation required' : 'Restore account access'}
                                  onClick={() => manageStaffStatus(p, 'active')}>Reactivate</button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

            </section>

            <StaffInvitationManager notify={notify} onChanged={loadProfiles} />

          </section>
        )}


        <footer className="admin-footer">
          <span>THE PRIME MEDIA · NEWSROOM</span>
          <span>{session.user.email} · {role}</span>
        </footer>

      </main>

    </div>
  )
}
