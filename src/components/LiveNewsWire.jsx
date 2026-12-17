// THE PRIME MEDIA — Public external-source Live News Wire.
// Shows linked headlines only; never displays private editorial drafts.
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'

function isSafePublisherUrl(raw) {
  try {
    const url = new URL(String(raw || ''))
    return url.protocol === 'https:' && !url.username && !url.password && !['localhost', '127.0.0.1'].includes(url.hostname)
  } catch { return false }
}

function timeAgo(raw) {
  if (!raw) return 'Recently'
  const ms = new Date(raw).getTime()
  if (!Number.isFinite(ms)) return 'Recently'
  const minutes = Math.max(0, Math.floor((Date.now() - ms) / 60000))
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

export default function LiveNewsWire() {
  const [items, setItems] = useState([])
  const [activeSource, setActiveSource] = useState('all')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [refreshedAt, setRefreshedAt] = useState('')
  const mounted = useRef(false)
  const inFlight = useRef(false)

  const load = useCallback(async () => {
    if (!supabase) {
      if (mounted.current) { setLoading(false); setUnavailable(true) }
      return
    }
    if (inFlight.current) return
    inFlight.current = true
    if (mounted.current) setRefreshing(true)
    try {
      const { data, error } = await supabase.functions.invoke('public-news-wire', { method: 'GET' })
      if (error) throw error
      if (!data || !Array.isArray(data.items)) throw new Error('Unexpected news-wire response')
      if (!mounted.current) return
      const valid = data.items.filter(row =>
        row && typeof row.title === 'string' && typeof row.source === 'string' &&
        typeof row.url === 'string' && isSafePublisherUrl(row.url)
      ).slice(0, 12)
      setItems(valid)
      setRefreshedAt(typeof data.refreshed_at === 'string' ? data.refreshed_at : new Date().toISOString())
      setUnavailable(false)
    } catch (error) {
      console.warn('Live News Wire request failed:', error?.message || error)
      if (mounted.current) setUnavailable(true)
    } finally {
      inFlight.current = false
      if (mounted.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    load()
    const updateIfVisible = () => { if (document.visibilityState === 'visible') load() }
    const timer = window.setInterval(updateIfVisible, 60000)
    window.addEventListener('focus', updateIfVisible)
    document.addEventListener('visibilitychange', updateIfVisible)
    return () => {
      mounted.current = false
      window.clearInterval(timer)
      window.removeEventListener('focus', updateIfVisible)
      document.removeEventListener('visibilitychange', updateIfVisible)
    }
  }, [load])

  const sources = [...new Set(items.map(item => item.source))]
  const visibleItems = activeSource === 'all' ? items : items.filter(item => item.source === activeSource)

  return (
    <section id="prime-live-news-wire" className="prime-wire" aria-label="Latest news from external news websites">
      <style>{`
        .prime-wire{margin:12px auto 24px;max-width:1420px;padding:20px 22px;background:linear-gradient(180deg,#f8faff,#fff);border:1px solid #e3e8f0;border-radius:16px;box-shadow:0 3px 14px rgba(30,46,77,.05)}
        .prime-wire-header{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:12px}
        .prime-wire-heading{display:flex;align-items:center;gap:10px;color:#14213d}
        .prime-wire-dot{width:9px;height:9px;background:#d31d30;border-radius:99px;box-shadow:0 0 0 5px rgba(211,29,48,.11)}
        .prime-wire-title{font-size:1.1rem;font-weight:850;letter-spacing:.02em;margin:0}
        .prime-wire-controls{display:flex;gap:9px;align-items:center;color:#64748b;font-size:.76rem}
        .prime-wire-refresh{border:1px solid #d4dce8;background:#fff;border-radius:8px;color:#14213d;cursor:pointer;padding:7px 10px;font-weight:700}
        .prime-wire-refresh:disabled{opacity:.55;cursor:wait}
        .prime-wire-caption{color:#56667e;font-size:.8rem;margin:0 0 12px}
        .prime-wire-filters{display:flex;gap:7px;flex-wrap:wrap;margin:0 0 13px}
        .prime-wire-chip{border:1px solid #d8e0ec;border-radius:99px;background:#fff;color:#334155;cursor:pointer;font-weight:700;font-size:.72rem;padding:6px 10px}
        .prime-wire-chip[aria-pressed="true"]{background:#172b4d;border-color:#172b4d;color:#fff}
        .prime-wire-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:11px}
        .prime-wire-card{display:flex;flex-direction:column;min-width:0;min-height:137px;padding:14px;background:#fff;color:#16243a;border:1px solid #e2e8f0;border-radius:12px;text-decoration:none;transition:border-color .15s,transform .15s}
        .prime-wire-card:hover,.prime-wire-card:focus-visible{border-color:#8ba6c6;transform:translateY(-2px);outline-offset:2px}
        .prime-wire-publisher{font-size:.69rem;letter-spacing:.04em;font-weight:850;color:#a40f2b;text-transform:uppercase;overflow-wrap:anywhere}
        .prime-wire-headline{font-size:.87rem;font-weight:750;line-height:1.45;overflow-wrap:anywhere;margin:8px 0 auto;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden}
        .prime-wire-age{color:#65758c;font-size:.69rem;margin-top:12px}
        .prime-wire-state{padding:14px 6px;color:#56667e;font-size:.88rem}
        @media(max-width:1000px){.prime-wire-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
        @media(max-width:580px){.prime-wire{padding:15px 13px;margin:10px 8px 20px}.prime-wire-grid{grid-template-columns:1fr}.prime-wire-card{min-height:106px}.prime-wire-title{font-size:1rem}}
        @media(prefers-reduced-motion:reduce){.prime-wire-card{transition:none}.prime-wire-card:hover{transform:none}}
      `}</style>
      <div className="prime-wire-header">
        <div className="prime-wire-heading"><span className="prime-wire-dot" aria-hidden="true"/><h2 className="prime-wire-title">LIVE NEWS WIRE</h2></div>
        <div className="prime-wire-controls">
          {refreshedAt && <span>Checked {new Date(refreshedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
          <button className="prime-wire-refresh" type="button" disabled={refreshing} onClick={load} aria-label="Refresh external news headlines">{refreshing ? 'Checking…' : '↻ Refresh'}</button>
        </div>
      </div>
      <p className="prime-wire-caption">Fresh headlines from approved external sources. Open the original report at its publisher. Updated periodically; not independently verified by The Prime Media.</p>
      {sources.length > 1 && (
        <div className="prime-wire-filters" aria-label="Filter news publishers">
          <button className="prime-wire-chip" type="button" aria-pressed={activeSource === 'all'} onClick={() => setActiveSource('all')}>All sources</button>
          {sources.map(source => <button className="prime-wire-chip" key={source} type="button" aria-pressed={activeSource === source} onClick={() => setActiveSource(source)}>{source}</button>)}
        </div>
      )}
      {loading ? <div className="prime-wire-state" role="status">Loading external headlines…</div> : (
        visibleItems.length ? (
          <div className="prime-wire-grid">
            {visibleItems.map(item => (
              <a key={item.url} className="prime-wire-card" href={item.url} target="_blank" rel="noopener noreferrer nofollow" title={`Read original report from ${item.source}`}>
                <span className="prime-wire-publisher">{item.source}</span>
                <span className="prime-wire-headline">{item.title}</span>
                <span className="prime-wire-age">{item.published_at ? 'Published ' : 'Collected '}{timeAgo(item.published_at || item.fetched_at)} · Original source ↗</span>
              </a>
            ))}
          </div>
        ) : <div className="prime-wire-state" role="status">{unavailable ? 'Live headlines are temporarily unavailable.' : 'No recent external headlines are available yet.'}</div>
      )}
      {unavailable && items.length > 0 && <p className="prime-wire-caption" role="status" style={{ marginTop: 12 }}>Showing the last available headlines while the connection recovers.</p>}
    </section>
  )
}
