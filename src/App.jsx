import { lazy, Suspense, useEffect, useMemo, useCallback, useState } from 'react'
import { supabase } from './supabaseClient'
import { CATEGORIES, fetchArticleBody, useLiveArticles } from './data/articles'
import TrackedAdvertisement from './components/TrackedAdvertisement.jsx'
import DailyEdition from './components/DailyEdition.jsx'
import NewsletterActionPage from './components/NewsletterActionPage.jsx'
import PrimeMediaFooter from './components/PrimeMediaFooter.jsx'
import SponsoredStoryDisclosure from './components/SponsoredStoryDisclosure.jsx'
import DOMPurify from 'dompurify'
import { sanitizePublicArticleBody, removeDuplicateSummaryLead, summaryRepeatsBody as articleSummaryRepeatsBody } from './lib/publicArticleContent.mjs'
import { articlePath, findArticleForRoute } from './lib/publicRoutes.mjs'
import { readPublicRoute, sectionPath, editionPath, editionStories, availableEditions } from './lib/publicDiscovery.mjs'
import { readSavedIds, toggleSavedId, READING_LIST_EVENT } from './lib/readingList.mjs'
import { isWebsiteTestArticle, getPublicArticleHeadline } from './lib/publicPresentation.mjs'
import { safeVideoEmbedUrl } from './lib/safeVideoEmbed.mjs'
import { buildArticleShareContent } from './lib/publicSocialSharing.mjs'
import { keepInternalArticleLinks, isOrdinaryArticleClick } from './lib/internalArticleLinks.mjs'
import { DEFAULT_READER_FONT_SIZE, normalizeReaderFontSize, createArticleHeadingId } from './lib/articleReaderPreferences.mjs'
import { getOrCreateReaderVisitorId, readLikedArticleIds, rememberLikedArticleId } from './lib/readerEngagementStorage.mjs'
import { readFollowedLiveCoverage, selectActiveLiveCoverage, toggleFollowedLiveCoverage } from './lib/liveCoverage.mjs'
import { getPublicCategoryMenuItems } from './lib/publicCategoryNavigation.mjs'
import { DEFAULT_PUBLIC_SITE_NAVIGATION, normalizePublicSiteNavigation } from './lib/publicSiteNavigation.mjs'
import { selectRelatedArticles, selectSidebarStories } from './lib/relatedArticles.mjs'
import { buildPublicSeo, buildPublicHomeSeo, safeJsonLd } from './lib/publicSeo.mjs'
import { formatPublishedDate } from './lib/articlePresentation.mjs'
import { formatRelativeNewsTime } from './lib/homepageEditorial.mjs'
import { createHomepageEditorialPlan } from './lib/homepageEditorialPlan.mjs'
import { selectHomepageOverflowStories } from './lib/homepageOverflow.mjs'
import { getPublicArticleSummary } from './lib/publicArticleSummary.mjs'
import { authorPath, readAuthorRoute, buildAuthorDirectory, findAuthorProfile, filterPublicStoriesWithAuthor } from './lib/publicAuthors.mjs'
import {
  clearRecentlyReadIds,
  readFollowedCategories,
  readRecentlyReadIds,
  rememberRecentlyReadId,
  selectFollowedStories,
  selectRecentlyReadArticles,
  toggleFollowedCategory
} from './lib/readerPersonalisation.mjs'
import { buildMostDiscussedData, buildReaderTrendData } from './lib/readerTrends.mjs'
import { statisticsAllowed, createArticleViewRecorder, setStatisticsPreference } from './lib/readerStatistics.mjs'
import './App.css'
import './styles/primeMediaDesignTokens.css'
import './styles/primeMedia2026.css'
import './styles/primeMediaHeaderBehavior.css'
import './styles/primeMediaSocialReader.css'
import './styles/primeMediaCompactLayout.css'
import './styles/primeMediaArticleExperience.css'
import './styles/primeMediaBreakingNews.css'
import './styles/primeMediaDailyEdition.css'
import './styles/primeMediaLiveNewsroom.css'
import './styles/primeMediaMobileApp.css'
import './styles/primeMediaEditorialHome.css'
import './styles/primeMediaHomepage13.css'
import './styles/primeMediaHomepage14.css'
import './styles/primeMediaHomepage15.css'
import './styles/primeMediaHomepage18.css'
import './styles/primeMediaReaderEngagement.css'
import './styles/primeMediaReaderExperience11.css'
import './styles/primeMediaReaderExperience12.css'
import './styles/primeMediaReaderPersonalisation.css'
import './styles/primeMediaReaderTrends.css'
import './styles/primeMediaPolish.css'

const AdminDashboard = lazy(() => import('./admin/AdminDashboard.jsx'))
const NewsroomPasswordReset = lazy(() => import('./admin/NewsroomPasswordReset.jsx'))
const StaffAcceptInvitation = lazy(() => import('./staff/StaffAcceptInvitation.jsx'))
const PrivateReaderChat = lazy(() => import('./components/PrivateReaderChat.jsx'))
const PublicInfoPage = lazy(() => import('./components/PublicInfoPage.jsx'))
const MAX_DEPTH = 3
const REPLIES_PREVIEW = 3
const ARTICLES_PER_PAGE = 12

function getReaderPreferenceStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}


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
// Primary publication categories are hover-first on desktop; mobile uses tap-to-open details.
function SiteNavigation({
  categories = CATEGORIES,
  activeCategory = 'All News',
  onSelectCategory,
  onSelectTopic,
  onFocusSearch = () => {},
  onOpenSavedStories = () => {},
  headerBehavior = DEFAULT_PUBLIC_SITE_NAVIGATION.headerBehavior,
  onHeaderBehaviorChange,
  topics = DEFAULT_PUBLIC_SITE_NAVIGATION.topics
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [hoveredTopicId, setHoveredTopicId] = useState(null)
  const desktopMenuTrigger = headerBehavior?.desktopMenuTrigger || 'hover'

  function selectCategory(nextCategory, event) {
    if (typeof onSelectCategory !== 'function') return
    const categoryMenu = event?.currentTarget?.closest('details')
    if (categoryMenu) categoryMenu.open = false
    const mobileMenu = event?.currentTarget?.closest('.mobile-sections-menu')
    if (mobileMenu) mobileMenu.open = false
    onSelectCategory(nextCategory)
    setMenuOpen(false)
    setHoveredTopicId(null)
  }

  function selectTopic(category, topic, event) {
    if (typeof onSelectTopic === 'function') onSelectTopic(category, topic)
    else selectCategory(category, event)
    setMenuOpen(false)
    setHoveredTopicId(null)
  }

  function handleCategoryPointerEnter(event, menuId, mobile) {
    if (mobile || desktopMenuTrigger !== 'hover') return
    if (event.pointerType === 'mouse' || event.pointerType === 'pen') {
      setHoveredTopicId(menuId)
    }
  }

  function handleCategoryPointerLeave(event, menuId, mobile) {
    if (mobile) return
    if (event.pointerType === 'mouse' || event.pointerType === 'pen') {
      setHoveredTopicId(current => current === menuId ? null : current)
    }
  }

  function handleTopicPointerEnter(event, topicId, mobile) {
    if (mobile || desktopMenuTrigger !== 'hover') return
    if (event.pointerType === 'mouse' || event.pointerType === 'pen') setHoveredTopicId(topicId)
  }

  function handleTopicPointerLeave(event, topicId, mobile) {
    if (mobile) return
    if (event.pointerType === 'mouse' || event.pointerType === 'pen') {
      setHoveredTopicId(current => current === topicId ? null : current)
    }
  }

  function handleTopicMenuKeyDown(event) {
    const menu = event.currentTarget
    const links = [...menu.querySelectorAll('.nav-topic-panel button, .nav-topic-panel a')]
    const currentIndex = links.indexOf(document.activeElement)
    const focusLink = index => links[Math.max(0, Math.min(links.length - 1, index))]?.focus()

    if (event.key === 'Escape') {
      event.preventDefault()
      menu.open = false
      setHoveredTopicId(null)
      const summary = menu.querySelector('summary')
      summary?.focus()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      event.preventDefault()
      focusLink(currentIndex < 0 ? 0 : currentIndex + 1)
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      event.preventDefault()
      focusLink(currentIndex < 0 ? links.length - 1 : currentIndex - 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      links[0]?.focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      links[links.length - 1]?.focus()
    }
  }

  const homeLink = (mobile = false) => (
    <button
      type="button"
      className={activeCategory === 'All News' ? 'active' : ''}
      aria-current={activeCategory === 'All News' ? 'page' : undefined}
      onClick={event => selectCategory('All News', event)}
    >
      {mobile ? 'Home' : 'Home'}
    </button>
  )

  const categoryMenus = (mobile = false) => categories
    .filter(category => category !== 'All News')
    .map(category => {
      const menuId = `category-${category.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
      const items = getPublicCategoryMenuItems(category)
      return (
        <details
          className={mobile ? 'nav-topic-menu nav-category-menu is-mobile' : 'nav-topic-menu nav-category-menu'}
          key={menuId}
          data-hover-open={!mobile && hoveredTopicId === menuId ? 'true' : undefined}
          onPointerEnter={event => handleCategoryPointerEnter(event, menuId, mobile)}
          onPointerLeave={event => handleCategoryPointerLeave(event, menuId, mobile)}
          onKeyDown={handleTopicMenuKeyDown}
          onClick={event => {
            if (!mobile && desktopMenuTrigger === 'hover' && event.target?.closest?.('summary')) {
              event.preventDefault()
              if (event.currentTarget?.open) event.currentTarget.open = false
              const menu = event.currentTarget
              menu.open = false
              setHoveredTopicId(menuId)
            }
          }}
        >
          <summary aria-label={`Explore ${category}`}>
            {category}
          </summary>
          <div className="nav-topic-panel">
            <div className="nav-topic-panel-heading">Explore {category}</div>
            <button type="button" onClick={event => selectCategory(category, event)}>All {category}</button>
            {items.map(topic => (
              <button type="button" key={topic} onClick={event => selectTopic(category, topic, event)}>{topic}</button>
            ))}
          </div>
        </details>
      )
    })

  const topicMenus = (mobile = false) => (topics || [])
    .filter(topic => topic.active && topic.showInHeader)
    .map(topic => {
      const menuId = `topic-${topic.id}`
      return (
        <details
          className={mobile ? 'nav-topic-menu nav-category-menu is-mobile' : 'nav-topic-menu nav-category-menu'}
          key={menuId}
          data-hover-open={!mobile && hoveredTopicId === topic.id ? 'true' : undefined}
          onPointerEnter={event => handleTopicPointerEnter(event, topic.id, mobile)}
          onPointerLeave={event => handleTopicPointerLeave(event, topic.id, mobile)}
          onKeyDown={handleTopicMenuKeyDown}
        >
          <summary>{topic.label}</summary>
          <div className="nav-topic-panel">
            <div className="nav-topic-panel-heading">Explore {topic.label}</div>
            {topic.children.filter(child => child.active).map(child => (
              <button type="button" key={child.id} onClick={event => selectTopic(topic.label, child.label, event)}>{child.label}</button>
            ))}
          </div>
        </details>
      )
    })

  return (
    <nav className="navigation" aria-label="Main publication navigation" data-desktop-trigger={desktopMenuTrigger}>
      <div className="navigation-inner">
        <button
          type="button"
          className="mobile-menu"
          aria-expanded={menuOpen}
          aria-controls="prime-media-nav-items"
          onClick={() => setMenuOpen(previous => !previous)}
        >
          <span aria-hidden="true">☰</span> Sections
        </button>
        <div
          id="prime-media-nav-items"
          className={menuOpen ? 'nav-items show' : 'nav-items'}
          data-desktop-trigger={desktopMenuTrigger}
        >
          {homeLink()}
          {categoryMenus()}
          {topicMenus()}
        </div>
        <details className="mobile-sections-menu">
          <summary aria-label="Browse news sections">Sections</summary>
          <div className="mobile-sections-panel">
            {homeLink(true)}
            {categoryMenus(true)}
            {topicMenus(true)}
          </div>
        </details>
        <div className="nav-utility-links">
          <button type="button" onClick={() => selectCategory('All News')}>Latest news</button>
          <button type="button" className="nav-utility-desktop-only" onClick={onFocusSearch}>Search</button>
          <button type="button" className="nav-utility-desktop-only" onClick={onOpenSavedStories}>Saved stories</button>
          <a href="/edition/">Daily ePaper</a>
          <a href="/about/">About</a>
          <a href="/contact/">Contact</a>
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

function ArticleReadingProgress({ articleId }) {
  const [progress, setProgress] = useState(0)
  useEffect(() => {
    const updateProgress = () => {
      const article = document.querySelector('.article-reader')
      if (!article) return setProgress(0)
      const rect = article.getBoundingClientRect()
      const total = Math.max(1, article.offsetHeight - window.innerHeight)
      const travelled = Math.max(0, Math.min(total, -rect.top))
      setProgress(Math.round((travelled / total) * 100))
    }
    updateProgress()
    window.addEventListener('scroll', updateProgress, { passive: true })
    window.addEventListener('resize', updateProgress)
    return () => {
      window.removeEventListener('scroll', updateProgress)
      window.removeEventListener('resize', updateProgress)
    }
  }, [articleId])
  return (
    <div className="article-reading-progress" role="progressbar" aria-label="Article reading progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
      <span style={{ width: `${progress}%` }} />
    </div>
  )
}

function ArticleReaderControls({ articleId }) {
  const [fontSize, setFontSize] = useState(() => {
    const storage = getReaderPreferenceStorage()
    return normalizeReaderFontSize(storage?.getItem('prime-media-reader-font-size') ?? DEFAULT_READER_FONT_SIZE)
  })

  useEffect(() => {
    const storage = getReaderPreferenceStorage()
    try { storage?.setItem('prime-media-reader-font-size', String(fontSize)) } catch {}
    const articleBody = document.getElementById('article-body-content')
    if (articleBody) articleBody.style.fontSize = `${fontSize}px`
  }, [fontSize, articleId])

  return (
    <div className="article-reader-controls" aria-label="Reading tools">
      <button type="button" aria-label="Decrease article text size" onClick={() => setFontSize(size => normalizeReaderFontSize(size - 1))}>A−</button>
      <output aria-live="polite" aria-label="Current article text size">{fontSize}px</output>
      <button type="button" aria-label="Increase article text size" onClick={() => setFontSize(size => normalizeReaderFontSize(size + 1))}>A+</button>
      <button type="button" onClick={() => window.print()}>Print</button>
    </div>
  )
}

function ArticleTableOfContents({ articleId }) {
  const [headings, setHeadings] = useState([])
  useEffect(() => {
    const root = document.getElementById('article-body-content')
    if (!root) {
      setHeadings([])
      return
    }
    const usedHeadingIds = new Set()
    let headingIndex = 0
    root.querySelectorAll('h2, h3').forEach(heading => {
      const baseId = createArticleHeadingId(heading.textContent, headingIndex++)
      let id = baseId
      let suffix = 2
      while (usedHeadingIds.has(id)) id = `${baseId}-${suffix++}`
      usedHeadingIds.add(id)
      heading.id = id
    })
    const contents = root.querySelectorAll('h2[id], h3[id]')
    setHeadings(Array.from(contents).map(heading => ({
      id: heading.id,
      text: heading.textContent?.trim() || 'Section'
    })))
  }, [articleId])

  if (!headings.length) return null
  return (
    <nav className="article-table-of-contents" aria-label="In this story">
      <h2>In this story</h2>
      <ol>
        {headings.map(heading => <li key={heading.id}><a href={`#${heading.id}`}>{heading.text}</a></li>)}
      </ol>
    </nav>
  )
}

function ArticleTools({ article }) {
  const [saved, setSaved] = useState(() => readSavedIds(getReaderPreferenceStorage()).includes(String(article?.id)))
  const [feedback, setFeedback] = useState('')

  useEffect(() => {
    const syncSavedState = () => setSaved(readSavedIds(getReaderPreferenceStorage()).includes(String(article?.id)))
    syncSavedState()
    window.addEventListener(READING_LIST_EVENT, syncSavedState)
    window.addEventListener('storage', syncSavedState)
    return () => {
      window.removeEventListener(READING_LIST_EVENT, syncSavedState)
      window.removeEventListener('storage', syncSavedState)
    }
  }, [article?.id])

  function toggleSaved() {
    const storage = getReaderPreferenceStorage()
    if (!storage) {
      setFeedback('Your browser could not save this article.')
      return
    }
    try {
      const nextSaved = toggleSavedId(String(article.id), storage)
      setSaved(nextSaved)
      window.dispatchEvent(new Event(READING_LIST_EVENT))
      setFeedback(nextSaved ? 'Saved to your reading list on this device.' : 'Removed from your reading list.')
    } catch {
      setFeedback('Your browser could not save this article.')
    }
  }

  const url = typeof window !== 'undefined' ? window.location.href : ''
  const share = buildArticleShareContent(article, url)
  const encodedUrl = encodeURIComponent(url)
  const encodedSocialText = encodeURIComponent(share.socialText)
  const encodedMessage = encodeURIComponent(share.messageText)

  async function copyShareContent() {
    try {
      await navigator.clipboard.writeText(share.copyText)
      setFeedback('Story and link copied.')
    } catch {
      setFeedback('Copy is unavailable. Use one of the sharing links instead.')
    }
  }

  async function shareStory() {
    if (typeof navigator.share !== 'function') {
      setFeedback('Sharing is not supported in this browser. Use a sharing link instead.')
      return
    }
    try {
      await navigator.share({
        title: share.title,
        text: share.summary,
        url: share.url
      })
      setFeedback('Share sheet opened.')
    } catch (error) {
      if (error?.name !== 'AbortError') setFeedback('The share sheet could not be opened.')
    }
  }

  return (
    <div className="article-tools" aria-label="Article actions">
      <button type="button" className={saved ? 'article-tool-button is-saved' : 'article-tool-button'} onClick={toggleSaved} aria-pressed={saved}>
        <span aria-hidden="true">{saved ? '★' : '☆'}</span> {saved ? 'Saved' : 'Save story'}
      </button>
      <button type="button" className="article-tool-button" onClick={copyShareContent}>Copy story + link</button>
      <button type="button" className="article-tool-button" onClick={shareStory}>Share story</button>
      <a className="article-tool-button" href={`https://wa.me/?text=${encodedMessage}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
      <a className="article-tool-button" href={`https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`} target="_blank" rel="noopener noreferrer">Facebook</a>
      <a className="article-tool-button" href={`https://twitter.com/intent/tweet?text=${encodedSocialText}&url=${encodedUrl}`} target="_blank" rel="noopener noreferrer">X</a>
      <a className="article-tool-button" href={`https://t.me/share/url?url=${encodedUrl}&text=${encodedSocialText}`} target="_blank" rel="noopener noreferrer">Telegram</a>
      {feedback && <span className="article-tools-feedback" role="status">{feedback}</span>}
    </div>
  )
}

function RelatedStories({ articles = [], current, excludeIds = [], onOpen }) {
  const related = selectRelatedArticles(articles, current, { excludeIds })

  if (!related.length) return null
  return (
    <section className="related-stories" aria-labelledby="related-stories-title">
      <div className="related-stories-heading"><h2 id="related-stories-title">Also read</h2></div>
      <div className="related-stories-grid">
        {related.map(item => (
          <a className="related-story-card" key={item.id} href={articlePath(item)} onClick={event => { event.preventDefault(); onOpen?.(item) }}>
            <PublicArticleImage src={item.image} alt={item.imageAlt || ''} className="related-story-image" fallbackClassName="related-story-placeholder" />
            <span>{item.category}</span><strong>{getPublicArticleHeadline(item)}</strong>
            <PublicArticleSummary article={item} isTestContent={isWebsiteTestArticle(item)} />
          </a>
        ))}
      </div>
    </section>
  )
}


function PublicArticleImage({
  src,
  alt = '',
  className = 'news-card-image',
  fallbackClassName = 'image-placeholder',
  loading = 'lazy',
  fetchPriority
}) {
  const [failedSrc, setFailedSrc] = useState('')
  useEffect(() => { setFailedSrc('') }, [src])
  if (!src || failedSrc === src) {
    return (
      <div className={`image-placeholder ${fallbackClassName}`} role="img" aria-label={alt ? `${alt}. Photograph unavailable` : 'Photograph unavailable'}>
        <span>Photograph unavailable</span>
      </div>
    )
  }
  return (
    <img
      className={className}
      src={src}
      alt={alt}
      loading={loading}
      fetchPriority={fetchPriority}
      decoding="async"
      onError={() => setFailedSrc(src)}
    />
  )
}

function PublicArticleSummary({ article, isTestContent = false, className = 'public-article-summary' }) {
  const summary = getPublicArticleSummary(article, isTestContent)
  if (!summary) return null
  return <p className={className}>{summary}</p>
}

function HomepageDiscoveryBar({ categories = CATEGORIES }) {
  return (
    <nav className="homepage-discovery-bar" aria-label="Explore news sections">
      <span className="homepage-discovery-kicker">EXPLORE THE NEWSROOM</span>
      <div className="homepage-discovery-links">
        {categories.filter(category => category !== 'All News').map(category => (
          <a href={sectionPath(category)} key={category}>{category}</a>
        ))}
      </div>
    </nav>
  )
}

function ReaderTrendingPanel(props) {
  return <ReaderTrendsPanel {...props} />
}

function LiveCoveragePanel({ articles = [], onOpen }) {
  const [followedIds, setFollowedIds] = useState(() => readFollowedLiveCoverage(getReaderPreferenceStorage()))
  const activeCoverage = useMemo(() => selectActiveLiveCoverage(articles, 5), [articles])
  const lead = activeCoverage[0]
  if (!lead) return null
  const leadVideo = safeVideoEmbedUrl(lead.video)

  function toggleFollow(articleId) {
    setFollowedIds(current => toggleFollowedLiveCoverage(getReaderPreferenceStorage(), articleId, current))
  }

  return (
    <section id="prime-live-coverage" className="prime-live-coverage" aria-labelledby="prime-live-coverage-title">
      <div className="prime-live-heading">
        <div>
          <span className="prime-live-kicker"><span aria-hidden="true" /> LIVE NOW</span>
          <h2 id="prime-live-coverage-title">Live Now</h2>
          <p>Follow active reporting updates published by The Prime Media newsroom.</p>
        </div>
        <span className="prime-live-now-pill"><span aria-hidden="true" /> LIVE</span>
      </div>
      <div className="prime-live-layout">
        <article className="prime-live-lead">
          {leadVideo ? (
            <div className="prime-live-player">
              <iframe src={lead.video} title={`${lead.title} — live video`} loading="lazy" referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation" allow="encrypted-media; picture-in-picture; web-share" allowFullScreen />
            </div>
          ) : lead.image ? (
            <img className="prime-live-lead-image" src={lead.image} alt={lead.imageAlt || ''} loading="lazy" decoding="async" />
          ) : (
            <div className="prime-live-image-placeholder" role="img" aria-label="Live coverage image unavailable">Live newsroom update</div>
          )}
          <div className="prime-live-lead-copy">
            <span className="prime-live-story-meta">{lead.category} · LIVE UPDATE</span>
            <h3>{lead.title}</h3>
            {lead.summary && <p>{lead.summary}</p>}
            <div className="prime-live-actions">
              <button type="button" className="prime-live-primary-action" onClick={() => onOpen?.(lead)}>Watch and read coverage</button>
              <button type="button" className="prime-live-follow-action" aria-pressed={followedIds.includes(String(lead.id))} onClick={() => toggleFollow(lead.id)}>
                {followedIds.includes(String(lead.id)) ? 'Following coverage' : '+ Follow coverage'}
              </button>
            </div>
            <p className="prime-live-participation-note">Open the latest update and join the moderated discussion.</p>
          </div>
        </article>
        {activeCoverage.length > 1 && (
          <aside className="prime-live-more" aria-label="More live coverage">
            <h3>More live coverage</h3>
            {activeCoverage.slice(1).map(article => (
              <div className="prime-live-more-item" key={article.id}>
                <a href={articlePath(article)} onClick={event => { event.preventDefault(); onOpen?.(article) }}>
                  {article.image && <img className="prime-live-more-image" src={article.image} alt="" loading="lazy" decoding="async" />}
                  <span>
                    <small>{article.category} · LIVE</small>
                    <strong>{article.title}</strong>
                  </span>
                </a>
                <button type="button" aria-pressed={followedIds.includes(String(article.id))} onClick={() => toggleFollow(article.id)}>
                  {followedIds.includes(String(article.id)) ? 'Following' : '+ Follow'}
                </button>
              </div>
            ))}
          </aside>
        )}
      </div>
    </section>
  )
}

function HomepageCategorySection({ category, stories = [], onOpen }) {
  if (!stories.length) return null
  return (
    <section className="homepage-category-section" aria-labelledby={`homepage-category-${category.toLowerCase()}`}>
      <div className="homepage-category-heading">
        <h2 id={`homepage-category-${category.toLowerCase()}`}>{category}</h2>
        <a href={sectionPath(category)}>More {category} →</a>
      </div>
      <div className="homepage-category-grid">
        {stories.map(item => (
          <a
            className="homepage-category-card"
            href={articlePath(item)}
            key={item.id}
            onClick={event => {
              event.preventDefault()
              onOpen?.(item)
            }}
          >
            <PublicArticleImage src={item.image} alt={item.imageAlt || ''} className="homepage-category-image" fallbackClassName="homepage-category-placeholder" />
            <strong>{getPublicArticleHeadline(item)}</strong>
            <PublicArticleSummary article={item} isTestContent={isWebsiteTestArticle(item)} />
            <small>{formatRelativeNewsTime(item.datePublished || item.date)}</small>
          </a>
        ))}
      </div>
    </section>
  )
}

function HomepageContributors({ articles = [] }) {
  const contributors = buildAuthorDirectory(articles).slice(0, 8)
  if (!contributors.length) return null
  return (
    <section className="homepage-contributors" aria-labelledby="homepage-contributors-title">
      <div className="homepage-category-heading">
        <h2 id="homepage-contributors-title">Our contributors</h2>
        <p>Profile details are limited to verified byline information.</p>
      </div>
      <div className="homepage-contributors-grid">
        {contributors.map(author => (
          <a href={authorPath(author.name)} key={author.slug}>
            <strong>{author.name}</strong>
            <span>{author.articleCount} {author.articleCount === 1 ? 'published story' : 'published stories'}</span>
          </a>
        ))}
      </div>
    </section>
  )
}

function ReaderPersonalisationPanel({ articles = [], currentId = null, onOpen }) {
  const storage = getReaderPreferenceStorage()
  const categories = CATEGORIES.filter(category => category !== 'All News')
  const [followedCategories, setFollowedCategories] = useState(
    () => readFollowedCategories(storage, categories)
  )
  const [recentlyReadIds, setRecentlyReadIds] = useState(
    () => readRecentlyReadIds(storage, 8)
  )

  const followedStories = useMemo(
    () => selectFollowedStories(articles, followedCategories, currentId, 4),
    [articles, followedCategories, currentId]
  )
  const recentStories = useMemo(
    () => selectRecentlyReadArticles(articles, recentlyReadIds, currentId, 4),
    [articles, recentlyReadIds, currentId]
  )

  function toggleCategory(category) {
    setFollowedCategories(current =>
      toggleFollowedCategory(storage, category, current, categories)
    )
  }

  function clearHistory() {
    setRecentlyReadIds(clearRecentlyReadIds(getReaderPreferenceStorage()))
  }

  function storyLink(article, className = 'reader-personalised-card') {
    return (
      <a
        className={className}
        key={article.id}
        href={articlePath(article)}
        onClick={event => {
          event.preventDefault()
          onOpen?.(article)
        }}
      >
        <PublicArticleImage src={article.image} alt={article.imageAlt || ''} className="reader-personalised-image" fallbackClassName="reader-personalised-placeholder" />
        <span>{article.category}</span>
        <strong>{getPublicArticleHeadline(article)}</strong>
        <PublicArticleSummary article={article} isTestContent={isWebsiteTestArticle(article)} />
        <small>{formatPublishedDate(article.datePublished || article.date) || 'Latest'}</small>
      </a>
    )
  }

  return (
    <section className="reader-personalisation" aria-labelledby="reader-personalisation-title">
      <div className="reader-personalisation-heading">
        <div>
          <span className="section-kicker">YOUR PRIME MEDIA</span>
          <h2 id="reader-personalisation-title">Make your news feed yours</h2>
          <p>Your choices stay on this device. Follow the desks you want to see.</p>
        </div>
      </div>
      <div className="reader-follow-topics" aria-label="Follow newsroom sections">
        {categories.map(category => {
          const isFollowing = followedCategories.includes(category)
          return (
            <button
              type="button"
              key={category}
              className={`reader-topic-chip${isFollowing ? ' is-following' : ''}`}
              aria-pressed={isFollowing}
              onClick={() => toggleCategory(category)}
            >
              <span aria-hidden="true">{isFollowing ? '✓' : '+'}</span>
              {category}
            </button>
          )
        })}
      </div>
      <div className="reader-personalised-block">
        <div className="reader-personalised-subheading">
          <h3>Stories from your followed desks</h3>
          <span>{followedCategories.length} {followedCategories.length === 1 ? 'desk' : 'desks'} followed</span>
        </div>
        {followedStories.length ? (
          <div className="reader-personalised-grid">{followedStories.map(article => storyLink(article))}</div>
        ) : (
          <p className="reader-personalised-empty">Follow a section above to see its latest published stories here.</p>
        )}
      </div>
      <div className="reader-personalised-block">
        <div className="reader-personalised-subheading">
          <h3>Pick up where you left off</h3>
          {recentStories.length > 0 && (
            <button type="button" className="reader-history-clear" onClick={clearHistory}>Clear history</button>
          )}
        </div>
        {recentStories.length ? (
          <div className="reader-recent-list">
            {recentStories.map(article => storyLink(article, 'reader-recent-story'))}
          </div>
        ) : (
          <p className="reader-personalised-empty">Stories you open will appear here. Your reading history is stored only on this device.</p>
        )}
      </div>
    </section>
  )
}

function ReaderTrendsPanel({ trending = [], mostDiscussed = [], onOpen }) {
  if (!trending.length && !mostDiscussed.length) return null

  function storyLink(article, className) {
    return (
      <a
        className={className}
        href={articlePath(article)}
        onClick={event => {
          event.preventDefault()
          onOpen?.(article)
        }}
      >
        <PublicArticleImage src={article.image} alt={article.imageAlt || ''} className="reader-trending-image" fallbackClassName="reader-trending-placeholder" />
        <span className="reader-trending-category">{article.category}</span>
        <strong>{getPublicArticleHeadline(article)}</strong>
        <PublicArticleSummary article={article} isTestContent={isWebsiteTestArticle(article)} />
      </a>
    )
  }

  return (
    <section className="reader-trending-panel" aria-labelledby="reader-trending-title">
      <div className="reader-trending-heading">
        <div>
          <span className="section-kicker">READER ACTIVITY</span>
          <h2 id="reader-trending-title">Trending with readers</h2>
          <p>Ranked using recorded likes and newsroom-approved comments.</p>
        </div>
      </div>
      <div className="reader-trending-layout">
        <div className="reader-trending-featured">
          {trending.map((item, index) => (
            <a
              className={`reader-trending-card${index === 0 ? ' is-lead' : ''}`}
              key={item.article.id}
              href={articlePath(item.article)}
              onClick={event => {
                event.preventDefault()
                onOpen?.(item.article)
              }}
            >
              {item.article.image && (
                <img className="reader-trending-image" src={item.article.image} alt={item.article.imageAlt || ''} loading="lazy" decoding="async" />
              )}
              <span className="reader-trending-category">{item.article.category}</span>
              <strong>{item.article.title}</strong>
              <small>{item.likeCount} likes · {item.commentCount} approved comments</small>
            </a>
          ))}
        </div>
        {mostDiscussed.length > 0 && (
          <aside className="reader-most-discussed" aria-labelledby="reader-most-discussed-title">
            <h3 id="reader-most-discussed-title">Most discussed</h3>
            <ol>
              {mostDiscussed.map(item => (
                <li key={item.article.id}>
                  {storyLink(item.article, 'reader-most-discussed-link')}
                  <small>approved {item.commentCount} comments</small>
                </li>
              ))}
            </ol>
          </aside>
        )}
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
    setLiked(readLikedArticleIds(getReaderPreferenceStorage()).includes(String(articleId)))
  }, [articleId])

  const loadEngagement = useCallback(async () => {
    if (!supabase || !articleId) { setLoading(false); return }
    setLoading(true)
    try {
      const { data, error } = await supabase.from('article_comments').select('id,article_id,author_name,comment,created_at,parent_id').eq('article_id', articleId).eq('status', 'approved').order('created_at', { ascending: true })
      if (error) throw error
      setComments(data || [])
      const { data: officialData, error: officialError } = await supabase.rpc('prime_media_public_comment_replies', { p_article_id: String(articleId) })
      if (officialError) { console.warn('Official newsroom replies are not available yet:', officialError.message); setOfficialReplies([]) }
      else setOfficialReplies(Array.isArray(officialData) ? officialData : [])
      const { count } = await supabase.from('article_likes').select('id', { count: 'exact', head: true }).eq('article_id', articleId)
      setLikes(count || 0)
      setLiked(readLikedArticleIds(getReaderPreferenceStorage()).includes(String(articleId)))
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
    if (!supabase || liked || sending) return
    const likeVisitorId = visitorId || getOrCreateReaderVisitorId(getReaderPreferenceStorage(), window.crypto)
    if (!likeVisitorId) { setMessage('Likes are unavailable in this browser.'); return }
    setVisitorId(likeVisitorId)
    setSending(true); setMessage('')
    try {
      const { error } = await supabase.from('article_likes').insert({ article_id: articleId, visitor_id: likeVisitorId })
      if (error) {
        if (error.code === '23505') {
          const { count } = await supabase.from('article_likes').select('id', { count: 'exact', head: true }).eq('article_id', articleId)
          setLikes(count || 0); setLiked(true); rememberLikedArticleId(String(articleId), getReaderPreferenceStorage()); setMessage('You have already liked this article.')
        } else throw error
        return
      }
      const { count } = await supabase.from('article_likes').select('id', { count: 'exact', head: true }).eq('article_id', articleId)
      setLikes(count || 0); setLiked(true); rememberLikedArticleId(String(articleId), getReaderPreferenceStorage()); setMessage('Thank you for liking this article!')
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
        <label htmlFor={`reply-name-${parent.id}`}>Your name</label>
        <input id={`reply-name-${parent.id}`} type="text" value={replyName} onChange={(e) => setReplyName(e.target.value)} minLength={2} maxLength={60} placeholder="Enter your name" required />
        <label htmlFor={`reply-text-${parent.id}`}>Your reply</label>
        <textarea id={`reply-text-${parent.id}`} value={replyText} onChange={(e) => setReplyText(e.target.value)} minLength={3} maxLength={2000} rows={3} placeholder="Write a thoughtful reply…" required />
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
        <div className="reader-comment-author">
          <span className="reader-comment-avatar" aria-hidden="true">{String(item.author_name || 'R').trim().slice(0, 1).toUpperCase()}</span>
          <strong>{item.author_name}</strong>
        </div>
        <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time>
        <p style={{ margin: '14px 0' }}>{item.comment}</p>
        {official.map(reply => <div className="official-newsroom-reply" key={reply.id}><span>THE PRIME MEDIA · OFFICIAL RESPONSE</span><p>{reply.reply}</p><small>{new Date(reply.created_at).toLocaleString('en-KE')}</small></div>)}
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap', marginTop: '12px' }}>
          {can && (
            <button type="button" className="reader-reply-button" onClick={() => { setReplyTo(replyTo === item.id ? null : item.id); setReplyName(''); setReplyText(''); setMessage('') }} style={{ display: 'inline-flex', background: '#c91520', color: '#fff', border: '2px solid #c91520', borderRadius: '5px', padding: '9px 20px', margin: '8px 0', cursor: 'pointer', fontSize: '14px', fontWeight: 'bold', zIndex: 2 }}>
              {replyTo === item.id ? 'Cancel reply' : '↩ Reply'}
            </button>
          )}
          {total > 0 && (
            <button type="button" className="reader-thread-toggle" onClick={() => setExpandedThreads((p) => ({ ...p, [item.id]: !p[item.id] }))} style={{ background: 'transparent', border: 'none', color: '#c91520', fontWeight: 'bold', cursor: 'pointer', padding: '8px' }}>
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
    <section className="reader-engagement" aria-labelledby="reader-engagement-title">
      <h2 id="reader-engagement-title">Join the conversation</h2>
      <p className="reader-moderation-note">Comments are reviewed before they appear publicly.</p>
      <div className="engagement-like">
        <div><strong>{likes}</strong> <span>{likes === 1 ? ' Like' : ' Likes'}</span></div>
        <button type="button" className={liked ? 'liked-button' : 'like-button'} onClick={handleLike} disabled={liked || sending || loading || !visitorId}>{liked ? '♥ Liked' : '♡ Like this article'}</button>
      </div>
      <div className="engagement-comments">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
          <h3>Comments ({topLevel.length}{replies > 0 && ` + ${replies} replies`})</h3>
          <button type="button" onClick={loadEngagement} disabled={loading || !visitorId}>{loading ? 'Loading...' : 'Refresh comments'}</button>
        </div>
        <form className="engagement-comment-form" onSubmit={handleComment}>
          <label htmlFor={`comment-name-${articleId}`}>Your name</label>
          <input id={`comment-name-${articleId}`} type="text" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={60} placeholder="Enter your name" required />
          <label htmlFor={`comment-text-${articleId}`}>Your comment</label>
          <textarea id={`comment-text-${articleId}`} value={comment} onChange={(e) => setComment(e.target.value)} minLength={3} maxLength={2000} rows={5} placeholder="What do you think about this story?" required />
          <p>Your comment will appear after newsroom moderation.</p>
          <button type="submit" disabled={sending}>{sending ? 'Submitting...' : 'Post comment'}</button>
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
function getArticleBodyBlocks(article) {
  if (!article) return []

  const rawBody = removeDuplicateSummaryLead(sanitizePublicArticleBody(typeof article.bodyHtml === 'string'
    ? article.bodyHtml
    : Array.isArray(article.content)
      ? article.content.join('\n\n')
      : typeof article.content === 'string' ? article.content : ''), article.summary)

  if (!rawBody.trim()) return []

  const hasHtml = /<\/?(?:p|h[1-6]|ul|ol|li|blockquote|img|figure|div|a|strong|em|u|br)\b/i.test(rawBody)

  if (!hasHtml) {
    return rawBody.split(/\n\s*\n/).map(text => text.trim())
      .filter(Boolean).map(text => ({ text }))
  }

  const sanitized = DOMPurify.sanitize(rawBody)
  const documentFragment = keepInternalArticleLinks(new DOMParser().parseFromString(sanitized, 'text/html'), window.location.origin)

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
  const [category, setCategory] = useState(() => readPublicRoute(window.location).category || 'All News')
  const [search, setSearch] = useState(() => readPublicRoute(window.location).search || '')
  const [visibleCount, setVisibleCount] = useState(ARTICLES_PER_PAGE)
  const [selectedId, setSelectedId] = useState(null)
  const [editionDate, setEditionDate] = useState(() => readPublicRoute(window.location).date || '')
  const [savedIds, setSavedIds] = useState(() => readSavedIds(getReaderPreferenceStorage()))
  const [savedOnly, setSavedOnly] = useState(() => readPublicRoute(window.location).type === 'saved')
  const [headerBehavior, setHeaderBehavior] = useState(DEFAULT_PUBLIC_SITE_NAVIGATION.headerBehavior)
  const [publicTopics, setPublicTopics] = useState(DEFAULT_PUBLIC_SITE_NAVIGATION.topics)
  const [articleBodies, setArticleBodies] = useState({})
  const [articleBodyLoadingId, setArticleBodyLoadingId] = useState(null)
  const [articleBodyErrorId, setArticleBodyErrorId] = useState(null)
  const [readerTrends, setReaderTrends] = useState(null)
  const [routeKind, setRouteKind] = useState(() => readAuthorRoute(window.location).type === 'author' ? 'author' : readPublicRoute(window.location).type)
  const [authorSlug, setAuthorSlug] = useState(() => readAuthorRoute(window.location).slug || '')
  const [articleNotFound, setArticleNotFound] = useState(false)
  const [advertisements, setAdvertisements] = useState([])
  const [overlayClosed, setOverlayClosed] = useState(false)
  const [readerStatisticsEnabled, setReaderStatisticsEnabled] = useState(() => statisticsAllowed(getReaderPreferenceStorage()))
  const [recordReaderView] = useState(createArticleViewRecorder)
  useEffect(() => {
    const sync = () => setReaderStatisticsEnabled(statisticsAllowed(getReaderPreferenceStorage()))
    window.addEventListener('storage', sync)
    window.addEventListener('focus', sync)
    return () => { window.removeEventListener('storage', sync); window.removeEventListener('focus', sync) }
  }, [])

  useEffect(() => {
    const syncSavedStories = () => setSavedIds(readSavedIds(getReaderPreferenceStorage()))
    window.addEventListener(READING_LIST_EVENT, syncSavedStories)
    window.addEventListener('storage', syncSavedStories)
    return () => {
      window.removeEventListener(READING_LIST_EVENT, syncSavedStories)
      window.removeEventListener('storage', syncSavedStories)
    }
  }, [])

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

  useEffect(() => {
    if (!supabase) return undefined
    let active = true
    const loadPublicNavigation = async () => {
      try {
        const { data, error } = await supabase
          .from('prime_public_site_navigation')
          .select('config')
          .eq('id', 1)
          .maybeSingle()
        if (error) throw error
        if (!active || !data?.config) return
        const normalized = normalizePublicSiteNavigation(data.config)
        setHeaderBehavior(normalized.headerBehavior)
        setPublicTopics(normalized.topics)
      } catch (error) {
        console.warn('Public site navigation settings are using safe defaults:', error?.message || error)
      }
    }
    loadPublicNavigation()
    const channel = supabase.channel('prime-public-site-navigation-header')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'prime_public_site_navigation' }, loadPublicNavigation)
      .subscribe()
    return () => {
      active = false
      if (channel) supabase.removeChannel(channel)
    }
  }, [])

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
          .select('id,title,image_url,video_url,link_url,placement,is_active,created_at,media_type,media_url,display_style,start_date,end_date,article_position')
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

  const selectedBase = useMemo(
    () => (selectedId ? articles.find(article => String(article.id) === String(selectedId)) : null),
    [articles, selectedId]
  )
  const hasCachedArticleBody = Boolean(selectedId && Object.prototype.hasOwnProperty.call(articleBodies, selectedId))
  const selectedHasBody = Array.isArray(selectedBase?.content)
    ? selectedBase.content.length > 0
    : Boolean(selectedBase?.content)

  useEffect(() => {
    if (!selectedId || !selectedBase || selectedHasBody || hasCachedArticleBody) return undefined
    let active = true
    setArticleBodyLoadingId(selectedId)
    setArticleBodyErrorId(null)
    fetchArticleBody(selectedId)
      .then(body => {
        const content = Array.isArray(body)
          ? body
          : typeof body === 'string'
            ? body.split(/\n\n+/).filter(Boolean)
            : []
        if (active) setArticleBodies(current => ({ ...current, [selectedId]: content }))
      })
      .catch(error => {
        console.warn('Public article body could not be loaded:', error?.message || error)
        if (active) {
          setArticleBodies(current => ({ ...current, [selectedId]: [] }))
          setArticleBodyErrorId(selectedId)
        }
      })
      .finally(() => {
        if (active) setArticleBodyLoadingId(current => current === selectedId ? null : current)
      })
    return () => { active = false }
  }, [selectedId, selectedBase, selectedHasBody, hasCachedArticleBody])

  const selected = useMemo(() => {
    if (!selectedBase) return null
    return hasCachedArticleBody
      ? { ...selectedBase, content: articleBodies[selectedId] }
      : selectedBase
  }, [selectedBase, hasCachedArticleBody, articleBodies, selectedId])
  const isHomepage = routeKind === 'home' && !selected && !articleNotFound && category === 'All News'
  const articleBodyBlocks = useMemo(() => getArticleBodyBlocks(selected), [selected])
  const trackableArticleId = routeKind === 'article' && selected && !isWebsiteTestArticle(selected) && articleBodyBlocks.length > 0 ? selected.id : null
  useEffect(() => {
    if (!trackableArticleId || !readerStatisticsEnabled || !supabase) return undefined
    const recordVisible = () => {
      if (document.visibilityState !== 'visible') return
      try {
        const local = getReaderPreferenceStorage()
        if (!local || !statisticsAllowed(local)) return
        void recordReaderView({ client: supabase, articleId: trackableArticleId, local, session: window.sessionStorage, uuid: () => window.crypto.randomUUID() })
      } catch { /* Optional statistics must never interrupt reading. */ }
    }
    recordVisible()
    document.addEventListener('visibilitychange', recordVisible)
    return () => document.removeEventListener('visibilitychange', recordVisible)
  }, [trackableArticleId, readerStatisticsEnabled, recordReaderView])

  const selectedBodyText = Array.isArray(selected?.content)
    ? selected.content.join('\n\n')
    : typeof selected?.content === 'string' ? selected.content : String(selected?.bodyHtml || '')
  const summaryRepeatsBody = Boolean(selected?.summary && articleSummaryRepeatsBody(selectedBodyText, selected.summary))

  useEffect(() => {
    if (selectedId) rememberRecentlyReadId(getReaderPreferenceStorage(), selectedId)
  }, [selectedId])

  // Keep metadata, canonical URL and NewsArticle structured data aligned with
  // the actual published story. New URLs are readable /news/:slug paths;
  // legacy hash links remain resolvable for existing shares and bookmarks.
  useEffect(() => {
    const publicEditionArticles = articles.filter(article => !isWebsiteTestArticle(article))
    const seoEditionDate = editionDate || availableEditions(publicEditionArticles)[0] || ''
    const editionCollectionStories = editionStories(publicEditionArticles, seoEditionDate)
    const editionCanonical = `${window.location.origin}${editionPath(seoEditionDate)}`
    const editionLabel = seoEditionDate
      ? new Date(`${seoEditionDate}T12:00:00Z`).toLocaleDateString('en-KE', { timeZone: 'Africa/Nairobi', day: 'numeric', month: 'long', year: 'numeric' })
      : 'Latest edition'
    const seo = routeKind === 'edition'
      ? {
          title: `Daily ePaper — ${editionLabel} | THE PRIME MEDIA`,
          description: `Published Prime Media headlines and summaries for ${editionLabel}.`,
          canonical: editionCanonical,
          image: '',
          published: '',
          modified: '',
          structuredData: {
            '@context': 'https://schema.org',
            '@type': 'CollectionPage',
            name: `Daily ePaper — ${editionLabel}`,
            description: `Published Prime Media headlines and summaries for ${editionLabel}.`,
            url: editionCanonical,
            mainEntity: editionCollectionStories.map(article => ({
              '@type': 'NewsArticle',
              headline: getPublicArticleHeadline(article),
              url: `${window.location.origin}${articlePath(article)}`
            }))
          }
        }
      : selected ? buildPublicSeo(selected, window.location.origin) : buildPublicHomeSeo(window.location.origin)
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
  }, [selected, routeKind, articles, editionDate])

  useEffect(() => {
    const sync = () => {
      const authorRoute = readAuthorRoute(window.location)
      const route = authorRoute.type === 'author' ? authorRoute : readPublicRoute(window.location)
      const match = findArticleForRoute(articles, route)
      setRouteKind(route.type)
      setAuthorSlug(authorRoute.type === 'author' ? authorRoute.slug : '')
      setSelectedId(match ? String(match.id) : null)
      setArticleNotFound(route.type === 'article' && !loading && !match)
      setSavedOnly(route.type === 'saved')
      if (route.type === 'author') {
        setCategory('All News')
        setSearch('')
      } else if (route.type === 'section') {
        setCategory(route.category || 'All News')
        setSearch(route.search || '')
      } else if (route.type === 'saved') {
        setCategory('All News')
        setSearch(route.search || '')
        setSavedIds(readSavedIds(getReaderPreferenceStorage()))
      } else if (route.type === 'edition') {
        setEditionDate(route.date || '')
      } else if (route.type === 'home') {
        setCategory('All News')
        setSearch(route.search || '')
      }
    }
    sync()
    window.addEventListener('hashchange', sync)
    window.addEventListener('popstate', sync)
    return () => {
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('popstate', sync)
    }
  }, [articles, loading])

  const savedIdSet = useMemo(() => new Set(savedIds.map(String)), [savedIds])
  const filtered = useMemo(() => filterPublicStoriesWithAuthor(articles, {
    category,
    search,
    savedIds: savedOnly ? savedIds : null,
    author: routeKind === 'author' ? authorSlug : ''
  }), [articles, category, search, savedOnly, savedIds, routeKind, authorSlug])
  const authorProfile = useMemo(
    () => routeKind === 'author' ? findAuthorProfile(articles, authorSlug) : null,
    [articles, routeKind, authorSlug]
  )
  const contributors = useMemo(() => buildAuthorDirectory(articles), [articles])
  const editorPicks = useMemo(
    () => articles.filter(item => item.featured === true && !isWebsiteTestArticle(item)).slice(0, 4),
    [articles]
  )
  const featured = filtered.find(article => article.featured && !isWebsiteTestArticle(article)) || filtered.find(article => !isWebsiteTestArticle(article)) || filtered[0]
  const showFeatured = Boolean(featured && !search && category === 'All News' && !savedOnly)
  const showEditorialModules = isHomepage && !search && !savedOnly
  const homepagePlan = useMemo(() => createHomepageEditorialPlan(articles, featured, {
    latestLimit: 4,
    moreLimit: 3,
    categoryLimit: 3,
    categoryOrder: ['News', 'Politics', 'Business', 'Sports', 'Technology', 'Health', 'Entertainment']
  }), [articles, featured])
  const homepageOverflowStories = useMemo(
    () => selectHomepageOverflowStories(articles, homepagePlan.allocatedIds),
    [articles, homepagePlan]
  )
  const [homepageOverflowLimit, setHomepageOverflowLimit] = useState(12)
  const allocatedIds = useMemo(() => new Set(homepagePlan.allocatedIds.map(String)), [homepagePlan])
  const gridArticles = useMemo(() => showEditorialModules
    ? [...homepagePlan.latest, ...homepageOverflowStories.slice(0, homepageOverflowLimit)]
    : showFeatured ? filtered.filter(article => article.id !== featured.id) : filtered,
  [showEditorialModules, homepagePlan, homepageOverflowStories, homepageOverflowLimit, filtered, showFeatured, featured])
  const visibleArticles = useMemo(() => gridArticles.slice(0, visibleCount), [gridArticles, visibleCount])
  const sidebarStories = useMemo(() => showEditorialModules
    ? homepagePlan.moreStories
    : selectSidebarStories(articles, featured, 5),
  [showEditorialModules, homepagePlan, articles, featured])
  const editorialTopStories = sidebarStories
  const remainingCount = Math.max(0, gridArticles.length - visibleCount)
  useEffect(() => { setVisibleCount(ARTICLES_PER_PAGE) }, [category, search])

  const readEngagementRows = useCallback(async (table, approvedOnly = false) => {
    if (!supabase || !['article_likes', 'article_comments'].includes(table)) return []
    const articleIds = articles.map(article => String(article.id)).filter(Boolean)
    if (!articleIds.length) return []
    const rows = []
    for (let index = 0; index < articleIds.length; index += 100) {
      const batchIds = articleIds.slice(index, index + 100)
      for (let offset = 0; ; offset += 500) {
        let request = supabase.from(table).select('article_id').in('article_id', batchIds)
        if (approvedOnly) request = request.eq('status', 'approved')
        const { data, error } = await request.range(offset, offset + 499)
        if (error) throw error
        rows.push(...(data || []))
        if ((data || []).length < 500) break
      }
    }
    return rows
  }, [articles])

  useEffect(() => {
    let active = true
    async function loadReaderTrends() {
      if (!supabase || !articles.length) {
        setReaderTrends(null)
        return
      }
      try {
        const [likes, approvedComments] = await Promise.all([
          readEngagementRows('article_likes'),
          readEngagementRows('article_comments', true)
        ])
        if (!active) return
        setReaderTrends({
          trending: buildReaderTrendData(articles, likes, approvedComments, 5),
          mostDiscussed: buildMostDiscussedData(articles, approvedComments, 5)
        })
      } catch (error) {
        console.warn('Reader trend data is unavailable:', error?.message || error)
        if (active) setReaderTrends(null)
      }
    }
    loadReaderTrends()
    return () => { active = false }
  }, [articles, readEngagementRows])

  const activeLiveCoverage = useMemo(() => selectActiveLiveCoverage(articles, 5), [articles])
  const hasActiveLiveCoverage = activeLiveCoverage.length > 0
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

  const open = (a) => { if (a?.id) { setSavedOnly(false); setSelectedId(String(a.id)); setRouteKind('article'); setArticleNotFound(false); window.history.pushState({}, '', articlePath(a)); window.scrollTo({ top: 0, behavior: 'smooth' }) } }
  const close = () => { setSavedOnly(false); setSelectedId(null); setRouteKind('home'); setCategory('All News'); setSearch(''); setArticleNotFound(false); window.history.pushState({}, '', '/'); window.scrollTo({ top: 0, behavior: 'smooth' }) }

  function openSavedStories() {
    setSavedOnly(true)
    setSelectedId(null)
    setRouteKind('saved')
    setCategory('All News')
    setSearch('')
    setSavedIds(readSavedIds(getReaderPreferenceStorage()))
    setArticleNotFound(false)
    window.history.pushState({}, '', '/reading-list')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function focusLiveCoverage() {
    if (routeKind !== 'home' || selected || savedOnly || search || authorSlug || category !== 'All News') {
      setSavedOnly(false)
      setSelectedId(null)
      setRouteKind('home')
      setCategory('All News')
      setSearch('')
      setAuthorSlug('')
      window.history.pushState({}, '', '/#prime-live-coverage')
    }
    window.setTimeout(() => {
      const target = document.getElementById('prime-live-coverage') || document.getElementById('latest-news')
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 50)
  }

  function focusPublicSearch() {
    if (routeKind !== 'home' || selected || savedOnly || search || authorSlug || category !== 'All News') {
      setSavedOnly(false)
      setSelectedId(null)
      setRouteKind('home')
      setCategory('All News')
      setSearch('')
      setAuthorSlug('')
      window.history.pushState({}, '', '/')
    }
    window.setTimeout(() => {
      const input = document.getElementById('prime-public-search')
      input?.focus()
    }, 50)
  }

  const handleArticleBodyClick = event => {
    if (!isOrdinaryArticleClick(event)) return
    const anchor = event.target?.closest?.('.article-rich-text a[href]')
    if (!anchor) return
    let destination
    try { destination = new URL(anchor.href, window.location.origin) } catch { return }
    if (destination.origin !== window.location.origin) return
    const route = readPublicRoute(destination)
    const linkedArticle = findArticleForRoute(articles, route)
    if (linkedArticle) {
      event.preventDefault()
      open(linkedArticle)
    }
  }

  return (
    <div className="site">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <div className="publication-strip"><span>Independent journalism. Public-interest reporting.</span><span>Kenya · Africa · The world</span></div>
      <header className="masthead" data-header-position={headerBehavior.position}>
        <button className="brand" type="button" onClick={close}>
          THE PRIME MEDIA
        </button>
        <p>Independent journalism. Informed communities.</p>
        <div className="header-links">
          <span>{new Date().toLocaleDateString('en-GB', {
            weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
          })}</span>
          <a href="/admin">Newsroom sign in</a>
        </div>
      </header>

      <div className="site-header-spacer" aria-hidden="true" />
      <SiteNavigation
        categories={CATEGORIES}
        activeCategory={category}
        headerBehavior={headerBehavior}
        onHeaderBehaviorChange={setHeaderBehavior}
        topics={publicTopics}
        onFocusSearch={focusPublicSearch}
        onOpenSavedStories={openSavedStories}
        onSelectCategory={(nextCategory) => {
          setCategory(nextCategory)
          setSearch('')
          setSelectedId(null)
          setRouteKind(nextCategory === 'All News' ? 'home' : 'section')
          setArticleNotFound(false)
          window.history.pushState({}, '', sectionPath(nextCategory))
        }}
        onSelectTopic={(nextCategory, topic) => {
          const selectedCategory = CATEGORIES.includes(nextCategory) ? nextCategory : 'All News'
          setCategory(selectedCategory)
          setSearch(topic)
          setSelectedId(null)
          setRouteKind('section')
          setArticleNotFound(false)
          const base = sectionPath(selectedCategory)
          window.history.pushState({}, '', `${base}?q=${encodeURIComponent(topic)}`)
        }}
      />

      {headerTopAds.map(ad => (
        <TrackedAdvertisement key={ad.id} ad={ad} />
      ))}

      {/* Animated breaking-news alert: only indicates LIVE for explicitly live-tagged stories. */}
      
      <div className={breakingClass} style={breakingStyle} role="region" aria-label="Breaking news alert">
        <span className="prime-breaking-label">
          <span className="prime-breaking-pulse" aria-hidden="true" />
          BREAKING NEWS
        </span>
        <div className="prime-breaking-ticker">
          {breakingArticle ? (
            <a
              className="prime-breaking-story"
              href={articlePath(breakingArticle)}
              onClick={event => { event.preventDefault(); open(breakingArticle) }}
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
      </div>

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

      <div className={isHomepage ? "page-layout home-layout" : "page-layout"}>
        <aside className="sidebar left-sidebar">
          <div className="sidebar-section-directory">
            <h3>NEWS SECTIONS</h3>
            <div className="sidebar-section-links">
              {CATEGORIES.filter(item => item !== 'All News').map(item => (
                <a href={sectionPath(item)} key={item} onClick={event => {
                  event.preventDefault()
                  setSavedOnly(false)
                  setCategory(item)
                  setSearch('')
                  setSelectedId(null)
                  setRouteKind('section')
                  setArticleNotFound(false)
                  window.history.pushState({}, '', sectionPath(item))
                }}>{item}</a>
              ))}
            </div>
          </div>
          <div className="side-box"><h3>ABOUT US</h3><p>Independent reporting, clear context and informed communities across Kenya, Africa and the world.</p><a href="/about/">Meet Prime Media →</a></div>
        </aside>

        <main className="main-content" id="main-content" tabIndex={-1}>
          {!supabase && <div className="notice">Supabase is not configured. Live news and newsroom functions are unavailable.</div>}
          {usingFallback && supabase && <div className="notice">Showing cached stories while we reconnect.</div>}
          {error && <div className="notice" role="status">{articles.length ? 'Showing the last available news. Retrying the live connection.' : 'News is temporarily unavailable. Please try again shortly.'}</div>}

          {routeKind === 'author' ? (
            authorProfile ? (
              <section className="homepage-author-profile" aria-labelledby="homepage-author-title">
                <span className="section-kicker">CONTRIBUTOR PROFILE</span>
                <h1 id="homepage-author-title">{authorProfile.name}</h1>
                <p>{`Stories by ${authorProfile.name}`}</p>
                <p>Profile details are limited to verified byline information.</p>
                <div className="author-story-grid">
                  {authorProfile.stories.map(item => (
                    <article className="news-card" key={item.id}>
                      <div className="card-content">
                        <span className="category-label">{item.category}</span>
                        <h2><a href={articlePath(item)} onClick={event => { event.preventDefault(); open(item) }}>{getPublicArticleHeadline(item)}</a></h2>
                        <p>{getPublicArticleSummary(item, isWebsiteTestArticle(item)) || item.summary}</p>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            ) : <section className="public-empty-state"><h1>Contributor not found</h1><p>No published stories are currently associated with this byline.</p></section>
          ) : routeKind === 'edition' ? (
            <DailyEdition
              articles={articles}
              date={editionDate}
              loading={loading}
              onDate={nextDate => {
                setEditionDate(nextDate)
                window.history.pushState({}, '', editionPath(nextDate))
              }}
              onOpen={(event, story) => {
                event.preventDefault()
                open(story)
              }}
              onBack={close}
            />
          ) : routeKind === 'article' && loading && !selected ? (
            <section className="article-reader" role="status" aria-live="polite"><h1>Loading story…</h1><p>Retrieving the published article.</p></section>
          ) : articleNotFound ? (
            <section className="article-reader" role="status">
              <span className="category-label">404 · Story unavailable</span>
              <h1>This story could not be found</h1>
              <p>The article may have moved or is no longer published.</p>
              <button type="button" className="primary-button" onClick={close}>Return to latest news</button>
            </section>
          ) : selected ? (
            <article className="article-reader">
              <ArticleReadingProgress key={selected.id} articleId={selected.id} />
              <nav className="article-breadcrumbs" aria-label="Breadcrumb">
                <a href="/" onClick={event => { event.preventDefault(); close() }}>Home</a><span aria-hidden="true">/</span>
                <button type="button" onClick={() => { setCategory(selected.category); close() }}>{selected.category}</button><span aria-hidden="true">/</span>
                <span aria-current="page">Article</span>
              </nav>
              <button className="back-link" onClick={close}>← Back to news</button>
              <div className="article-heading-layout">
                <span className="category-label">{selected.category}</span>
                <h1>{getPublicArticleHeadline(selected)}</h1>
                {selected.is_live && <span className="article-live-coverage-badge"/>}
                {isWebsiteTestArticle(selected) && <span className="test-content-label">WEBSITE TEST CONTENT · NOT A CURRENT NEWS REPORT</span>}
                <p className="article-meta">By <a className="article-author-link" href={authorPath(selected.author)}>{selected.author}</a> · {formatPublishedDate(selected.datePublished || selected.date) || 'Publication time unavailable'} · {estimateReadingMinutes(selected)} min read</p>
              </div>
              <ArticleReaderControls articleId={selected.id} />

              <div className="reader-statistics-consent">
                <label>
                  <input
                    type="checkbox"
                    checked={readerStatisticsEnabled}
                    onChange={event => {
                      const enabled = event.currentTarget.checked
                      if (setStatisticsPreference(enabled, getReaderPreferenceStorage())) {
                        setReaderStatisticsEnabled(enabled)
                      }
                    }}
                    aria-describedby="reader-statistics-note"
                  />
                  <span>
                    <strong>Help improve Prime Media</strong>
                    <small id="reader-statistics-note">Allow optional article-read statistics using random browser and session IDs. No name or email is sent by this feature. Switch off anytime in the <a href="/privacy/">privacy settings</a>.</small>
                  </span>
                </label>
              </div>
              <details className="article-share-menu">
                <summary>Share and save</summary>
                <ArticleTools article={selected} />
              </details>
              <figure className="article-hero-figure">
                <PublicArticleImage src={selected.image} alt={selected.imageAlt || selected.title} className="hero-image" fallbackClassName="article-hero-placeholder" loading="eager" fetchPriority="high" />
                {(selected.imageCaption || selected.imageCredit || selected.imageLicense) && (
                  <figcaption>{[selected.imageCaption, selected.imageCredit && `Photo: ${selected.imageCredit}`, selected.imageLicense].filter(Boolean).join(' · ')}</figcaption>
                )}
              </figure>
              <SponsoredStoryDisclosure articleId={selected.id} />
              {safeVideoEmbedUrl(selected.video) && (
                <section className="article-video-section" aria-label="Watch article video">
                  <h2>Watch the story</h2>
                  <p>Stay on this article while you watch.</p>
                  <div className="video-frame"><iframe src={safeVideoEmbedUrl(selected.video)} title={selected.title} loading="lazy" referrerPolicy="strict-origin-when-cross-origin" allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowFullScreen /></div>
                </section>
              )}
              {!isWebsiteTestArticle(selected) && selected.summary && !summaryRepeatsBody && (
                <PublicArticleSummary article={selected} className="article-summary" />
              )}
              {articleTopAds.map(ad => (
                <TrackedAdvertisement key={`article-top-${ad.id}`} ad={ad} />
              ))}
              <ArticleTableOfContents articleId={selected.id} />
              <div className="article-body" id="article-body-content" tabIndex={-1} onClick={handleArticleBodyClick}>
                {!articleBodyBlocks.length && articleBodyLoadingId === selected.id && <p role="status">Retrieving the full story…</p>}
                {!articleBodyBlocks.length && articleBodyErrorId === selected.id && <p role="status">The full story is temporarily unavailable. Please try again shortly.</p>}
                {articleBodyBlocks.map((block, i) => {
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
              <ArticleEngagement key={selected.id} articleId={selected.id} />
              <RelatedStories articles={articles} current={selected} excludeIds={editorialTopStories.slice(0, 5).map(item => item.id)} onOpen={open} />
              <div className="article-navigation">
                <button disabled={currentIndex <= 0} onClick={() => currentIndex > 0 && open(articles[currentIndex - 1])}>← Previous article</button>
                <button disabled={currentIndex < 0 || currentIndex >= articles.length - 1} onClick={() => currentIndex >= 0 && currentIndex < articles.length - 1 && open(articles[currentIndex + 1])}>Next article →</button>
              </div>

            </article>
          ) : (
            <>
              <div className="search-box public-search-box"><label className="sr-only" htmlFor="prime-public-search">Search published news</label><input id="prime-public-search" type="search" aria-label="Search published news" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search headlines, topics, sections or authors" />{search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search">Clear</button>}</div>
              {!isHomepage && <button className="refresh-button" onClick={refresh}>Refresh published news</button>}
              {loading && <p>Loading latest news...</p>}
              {showFeatured && (
                <section className="featured-story">
                  <div className="featured-story-copy">
                    <span className="section-kicker">EDITOR'S LEAD</span>
                    <span className="category-label">{featured.category}</span>
                    <h1>{getPublicArticleHeadline(featured)}</h1>
                    {isWebsiteTestArticle(featured) && <span className="test-content-label">WEBSITE TEST CONTENT · NOT A CURRENT NEWS REPORT</span>}
                    <PublicArticleSummary article={featured} isTestContent={isWebsiteTestArticle(featured)} className="featured-story-summary" />
                    <div className="featured-story-footer">
                      <span>{featured.author ? `By ${featured.author}` : 'THE PRIME MEDIA'}</span>
                      <span>{formatPublishedDate(featured.datePublished || featured.date) || 'Latest'}</span>
                      <span>{estimateReadingMinutes(featured)} min read</span>
                    </div>
                    <a className="primary-button" href={articlePath(featured)} onClick={event => { event.preventDefault(); open(featured) }}>Read the full story →</a>
                  </div>
                  <PublicArticleImage src={featured.image} alt={featured.imageAlt || featured.title} className="featured-story-image" fallbackClassName="top-story-placeholder" loading="eager" fetchPriority="high" />
                </section>
              )}
              {isHomepage && <HomepageDiscoveryBar categories={CATEGORIES} />}
              {isHomepage && <LiveCoveragePanel articles={articles} onOpen={open} />}
              {isHomepage && editorPicks.length > 0 && (
                <section className="homepage-editor-picks" aria-labelledby="homepage-editor-picks-title">
                  <h2 id="homepage-editor-picks-title">EDITOR'S PICKS</h2>
                  <div className="homepage-category-grid">
                    {editorPicks.map(item => (
                      <a className="homepage-category-card" href={articlePath(item)} key={item.id} onClick={event => { event.preventDefault(); open(item) }}>
                        <PublicArticleImage src={item.image} alt={item.imageAlt || ''} className="homepage-category-image" fallbackClassName="homepage-category-placeholder" />
                        <strong>{getPublicArticleHeadline(item)}</strong>
                        <PublicArticleSummary article={item} isTestContent={isWebsiteTestArticle(item)} />
                        <small>{formatRelativeNewsTime(item.datePublished || item.date)}</small>
                      </a>
                    ))}
                  </div>
                </section>
              )}
              {isHomepage && contributors.length > 0 && <HomepageContributors articles={articles} />}
              {(!showFeatured || gridArticles.length > 0) && (showEditorialModules ? (
                <div className="homepage-latest-heading">
                  <h2 className="section-title" id="latest-news">Latest news</h2>
                  <p>Fresh reporting, in one place.</p>
                </div>
              ) : (
                <h2 className="section-title" id="latest-news">{category === 'All News' ? 'Latest news' : category}</h2>
              ))}
              {!loading && filtered.length === 0 && (
                <section className="public-empty-state" aria-live="polite">
                  <h3>{search ? 'No matching stories found' : 'Fresh reporting is on its way'}</h3>
                  <p>{search ? `We could not find a published story matching “${search}”. Try another keyword or browse a section.` : 'There are no published stories in this section at the moment. Check back soon for verified reporting and updates.'}</p>
                  {search ? <button type="button" className="primary-button" onClick={() => { setSearch(''); setCategory('All News') }}>Clear search</button> : <button type="button" className="primary-button" onClick={() => { setSearch(''); setCategory('All News'); refresh() }}>Browse latest news</button>}
                </section>
              )}
              <div className="article-grid">
                {visibleArticles.map((a) => (
                  <article className="news-card" key={a.id}>
                    <a className="news-card-image" href={articlePath(a)} onClick={event => { event.preventDefault(); open(a) }} aria-label={a.title}>
                      <PublicArticleImage src={a.image} alt={a.imageAlt || a.title} className="news-card-image" fallbackClassName="homepage-category-placeholder" />
                    </a>
                    <div className="card-content">
                      <span className="category-label">{a.category}</span>
                      {isWebsiteTestArticle(a) && <span className="test-content-label">WEBSITE TEST CONTENT · NOT A CURRENT NEWS REPORT</span>}
                      <h3><a href={articlePath(a)} onClick={event => { event.preventDefault(); open(a) }}>{getPublicArticleHeadline(a)}</a></h3>
                      <PublicArticleSummary article={a} isTestContent={isWebsiteTestArticle(a)} />
                      <div className="news-card-meta"><span>{formatRelativeNewsTime(a.datePublished || a.date)}</span><span>{estimateReadingMinutes(a)} min read</span></div>
                      <a className="article-link" href={articlePath(a)} onClick={event => { event.preventDefault(); open(a) }}>Read story <span aria-hidden="true">→</span></a>
                    </div>
                  </article>
                ))}
              </div>
              {showEditorialModules && Object.entries(homepagePlan.categorySections).map(([categoryName, stories]) => (
                <HomepageCategorySection key={categoryName} category={categoryName} stories={stories} onOpen={open} />
              ))}
              {isHomepage && !search && (
                <>
                  <ReaderPersonalisationPanel articles={articles} onOpen={open} />
                  <ReaderTrendingPanel
                    trending={readerTrends?.trending || []}
                    mostDiscussed={readerTrends?.mostDiscussed || []}
                    onOpen={open}
                  />
                </>
              )}
              {remainingCount > 0 && (
                <div style={{ display: 'flex', justifyContent: 'center', margin: '24px 0' }}>
                  <button
                    type="button"
                    className="load-more-button"
                    onClick={() => {
                      if (showEditorialModules) {
                        setHomepageOverflowLimit(limit => Math.min(limit + 6, homepageOverflowStories.length))
                      }
                      setVisibleCount(count => count + 6)
                    }}
                    aria-label={`Load more news articles. ${remainingCount} remaining`}
                  >
                    Load more stories
                  </button>
                </div>
              )}
              {!loading && gridArticles.length > ARTICLES_PER_PAGE && (
                <p aria-live="polite" style={{ textAlign: 'center', fontSize: '0.9rem', opacity: 0.75 }}>
                  Showing {visibleArticles.length} of {gridArticles.length} additional articles
                </p>
              )}
            </>
          )}
        </main>

        <aside className="sidebar right-sidebar">
          <h3>MORE FROM PRIME MEDIA</h3>
          {sidebarStories.map((a) => (
            <a className="top-story" key={a.id} href={articlePath(a)} onClick={event => { event.preventDefault(); open(a) }}>
              <PublicArticleImage src={a.image} alt={a.imageAlt || ''} className="top-story-image" fallbackClassName="top-story-placeholder" />
              <span className="top-story-copy"><small>{a.category}</small><strong>{getPublicArticleHeadline(a)}</strong><PublicArticleSummary article={a} isTestContent={isWebsiteTestArticle(a)} /></span>
            </a>
          ))}
          <div className="side-box"><h3>EDITORIAL</h3><p>Prime Media combines automated research safeguards with editorial review. Read our editorial standards.</p></div>
          {sidebarAds.map(ad => (
            <TrackedAdvertisement key={ad.id} ad={ad} />
          ))}
        </aside>
      </div>

      <nav className="prime-mobile-dock" aria-label="Quick navigation">
        <button type="button" onClick={close} aria-label="Home">Home</button>
        {hasActiveLiveCoverage && <button type="button" onClick={focusLiveCoverage} aria-label="Live coverage">Live</button>}
        <button type="button" onClick={openSavedStories} aria-label="Saved stories">Saved</button>
        <button type="button" onClick={focusPublicSearch} aria-label="Search news">Search</button>
      </nav>

      {!overlayClosed && overlayAd && (
        <div className="news-advertisement-overlay">
          <TrackedAdvertisement ad={overlayAd} onClose={() => setOverlayClosed(true)} />
        </div>
      )}

      <Suspense fallback={null}>
        <PrivateReaderChat />
      </Suspense>

      <PrimeMediaFooter />
    </div>
  )
}

export default function App() {
  const path = window.location.pathname
  const normalizedPath = path.replace(/\/+$/, '') || '/'
  const infoPath = normalizedPath.replace(/^\//, '')
  const infoPages = new Set(['about', 'editorial-standards', 'corrections', 'contact', 'privacy'])
  const route = path === '/staff/accept' || path === '/staff/accept/'
    ? <StaffAcceptInvitation />
    : normalizedPath === '/newsletter/confirm'
      ? <NewsletterActionPage action="confirm" />
      : normalizedPath === '/newsletter/unsubscribe'
        ? <NewsletterActionPage action="unsubscribe" />
        : normalizedPath === '/admin/reset-password'
          ? <NewsroomPasswordReset />
          : normalizedPath === '/admin' || normalizedPath.startsWith('/admin/')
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