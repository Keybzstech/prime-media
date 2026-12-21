import { publicSummary } from '../lib/publicArticleContent.mjs'
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { PUBLIC_CATEGORIES, normalizeArticleCategory, normalizeArticleTags } from '../lib/primeCategories.mjs'
import { resolvePublicByline } from '../lib/publicIdentity.mjs'

export const CATEGORIES = PUBLIC_CATEGORIES

const demoArticles = [
  {
    id: 'demo-1',
    title: 'Welcome to THE PRIME MEDIA',
    slug: 'welcome-to-the-prime-media',
    category: 'News',
    summary: 'Independent news and informed communities across Kenya, Africa and the world.',
    author: resolvePublicByline(import.meta.env.VITE_PUBLIC_BYLINE),
    image: '',
    content: [
      'Welcome to THE PRIME MEDIA. This is a demonstration article.',
      'Published stories from the newsroom will appear here when the database is connected.',
      'Use the newsroom dashboard to manage stories and editorial publishing.'
    ],
    featured: true,
    breaking: false,
    tags: ['News'],
    date: new Date().toLocaleDateString()
  }
]

function normalize(row, linkedMedia = null) {
  const linkedImageUrl = linkedMedia?.object_path
    ? supabase.storage.from('news-images').getPublicUrl(linkedMedia.object_path).data.publicUrl
    : ''

  return {
    id: String(row.id),
    title: row.title || '',
    slug: row.slug || '',
    category: normalizeArticleCategory(row.category),
    summary: publicSummary(row.summary),
    author: row.author_name || resolvePublicByline(import.meta.env.VITE_PUBLIC_BYLINE),
    // Historical recovery media is stored separately so attaching an image
    // cannot mutate the published article's trusted content hash or approval.
    image: String(row.hero_image || '').trim() || String(row.featured_image || '').trim() || linkedImageUrl || '',
    imageAlt: row.hero_image_alt || linkedMedia?.alt_text || '',
    imageCaption: row.hero_image_caption || linkedMedia?.caption || '',
    imageCredit: row.hero_image_credit || linkedMedia?.credit || '',
    imageLicense: row.hero_image_license || linkedMedia?.licence || '',
    imageSource: row.hero_image_source || (linkedMedia ? 'Verified Prime Media Library' : ''),
    video: row.video_url || '',
    content: Array.isArray(row.body)
      ? row.body
      : typeof row.body === 'string'
        ? row.body.split(/\n\n+/).filter(Boolean)
        : [],
    featured: Boolean(row.featured),
    breaking: Boolean(row.breaking),
    is_live: Boolean(row.is_live),
    tags: normalizeArticleTags(row.category, row.tags),
    date: row.published_at || row.created_at || '',
    datePublished: row.published_at || row.created_at || '',
    dateModified: row.updated_at || ''
  }
}

export async function fetchArticles() {
  if (!supabase) return import.meta.env.DEV ? demoArticles : []

  const rows = []
  for (let from = 0; ; from += 500) {
    const { data, error } = await supabase
      .from('articles')
      .select('id,title,slug,category,summary,author_name,hero_image,featured_image,hero_image_alt,hero_image_caption,hero_image_credit,hero_image_license,hero_image_source,video_url,featured,breaking,is_live,tags,published_at,created_at,updated_at')
      .eq('status', 'published').eq('is_public', true)
      .order('published_at', { ascending: false }).order('id')
      .range(from, from + 499)
    if (error) throw error
    rows.push(...(data || []))
    if ((data || []).length < 500) break
  }
  if (!rows.length) return []

  // The view is added by the historical-image recovery migration. If the
  // migration has not yet been applied, keep the existing article feed working.
  let mediaByArticle = new Map()
  try {
    const missing = rows.filter(row => !String(row.hero_image || '').trim() && !String(row.featured_image || '').trim())
    for (let from = 0; from < missing.length; from += 50) {
      const { data: linkedMedia, error: mediaError } = await supabase
        .from('v_newsroom_public_article_featured_media')
        .select('article_id,object_path,alt_text,caption,credit,licence')
        .in('article_id', missing.slice(from, from + 50).map(row => row.id))
      if (mediaError) throw mediaError
      for (const item of linkedMedia || []) mediaByArticle.set(String(item.article_id), item)
    }
  } catch (mediaError) {
    console.warn('Historical article image fallback is not available yet:', mediaError?.message || mediaError)
  }

  return rows.map(row => normalize(row, mediaByArticle.get(String(row.id))))
}

// The public catalogue carries only metadata; retrieve full text when a reader opens a story.
export async function fetchArticleBody(id) {
  if (!supabase) return demoArticles.find(article => article.id === id)?.content || []
  const { data, error } = await supabase.from('articles').select('body')
    .eq('id', id).eq('status', 'published').eq('is_public', true).maybeSingle()
  if (error) throw error
  if (!data) throw new Error('This story is no longer publicly available.')
  return Array.isArray(data.body) ? data.body : typeof data.body === 'string' ? data.body.split(/\n\n+/).filter(Boolean) : []
}

export function useLiveArticles() {
  const [articles, setArticles] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [usingFallback, setUsingFallback] = useState(false)

  const loaded = useRef(false)
  const inflight = useRef(null)
  const generation = useRef(0)
  const refresh = useCallback(() => {
    if (inflight.current) return inflight.current
    const request = generation.current
    if (!loaded.current) setLoading(true)
    const work = (async () => {
      try {
        const rows = await fetchArticles()
        if (generation.current !== request) return
        setArticles(rows)
        loaded.current = true
        setUsingFallback(false)
        setError('')
      } catch (err) {
        if (generation.current !== request) return
        console.error('Article loading error:', err)
        setError(err.message || 'Could not load articles.')
        // Never replace a configured live catalogue with fabricated demo articles.
        // Keep the last successful public response during transient errors.
      } finally {
        if (generation.current === request) {
          inflight.current = null
          setLoading(false)
        }
      }
    })()
    inflight.current = work
    return work
  }, [])

  useEffect(() => {
    refresh()
    let lastAutomaticRefresh = Date.now()
    const visibleRefresh = () => {
      if (document.visibilityState === 'hidden' || Date.now() - lastAutomaticRefresh < 10_000) return
      lastAutomaticRefresh = Date.now()
      refresh()
    }
    const timer = window.setInterval(visibleRefresh, 60_000)
    window.addEventListener('focus', visibleRefresh)
    document.addEventListener('visibilitychange', visibleRefresh)
    const channel = supabase?.channel('published-articles')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'articles' }, visibleRefresh)
      .subscribe()
    return () => {
      generation.current++
      inflight.current = null
      window.clearInterval(timer)
      window.removeEventListener('focus', visibleRefresh)
      document.removeEventListener('visibilitychange', visibleRefresh)
      if (channel) supabase.removeChannel(channel)
    }
  }, [refresh])

  return { articles, loading, error, refresh, usingFallback }
}
