import { useEffect, useMemo, useState } from 'react'
import { PREVIEW_FEATURE_ARTICLES } from '../data/previewFeatureArticles.mjs'

function readTime(article) {
  const words = article.paragraphs.join(' ').trim().split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.ceil(words / 220))
}

export default function BlogFeaturePreview() {
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('All features')
  const [selected, setSelected] = useState(null)
  const [feedback, setFeedback] = useState('')
  const categories = useMemo(() => ['All features', ...new Set(PREVIEW_FEATURE_ARTICLES.map(item => item.category))], [])
  const visible = useMemo(() => PREVIEW_FEATURE_ARTICLES.filter(item => {
    const matchesCategory = category === 'All features' || item.category === category
    const text = [item.title, item.summary, item.category, ...item.tags].join(' ').toLowerCase()
    return matchesCategory && text.includes(search.trim().toLowerCase())
  }), [category, search])

  useEffect(() => {
    const previousTitle = document.title
    const previousRobots = document.querySelector('meta[name="robots"]')?.getAttribute('content')
    document.title = selected ? `${selected.title} | Preview | THE PRIME MEDIA` : '10 Feature Articles | Publication Preview | THE PRIME MEDIA'
    let robots = document.querySelector('meta[name="robots"]')
    if (!robots) {
      robots = document.createElement('meta')
      robots.name = 'robots'
      document.head.appendChild(robots)
    }
    robots.content = 'noindex, nofollow, noarchive'
    return () => {
      document.title = previousTitle
      if (previousRobots == null) robots.remove()
      else robots.content = previousRobots
    }
  }, [selected])

  async function copyPreview() {
    try {
      await navigator.clipboard.writeText(window.location.href)
      setFeedback('Local preview address copied. It works on this computer only.')
    } catch { setFeedback('Copy the local preview address from the browser address bar.') }
  }

  return (
    <main className="pm-feature-preview">
      <header className="pm-feature-preview__header">
        <a className="pm-feature-preview__brand" href="/">THE PRIME <span>MEDIA</span></a>
        <a className="pm-feature-preview__back" href="/">Return to public website</a>
      </header>
      <section className="pm-feature-preview__notice" role="note">
        <strong>EDITORIAL PREVIEW — NOT PUBLISHED</strong>
        <span>These ten original sample features are for testing article cards, reading layouts, categories, tags and sharing. They are not verified news reports and have not been added to the live newsroom or database.</span>
      </section>
      {selected ? (
        <article className="pm-feature-preview__reader">
          <button type="button" className="pm-feature-preview__back-button" onClick={() => setSelected(null)}>← All ten features</button>
          <div className="pm-feature-preview__cover" data-category={selected.category} aria-hidden="true"><span>PRIME MEDIA · FEATURE PREVIEW</span></div>
          <div className="pm-feature-preview__article-inner">
            <span className="pm-feature-preview__category">{selected.category}</span>
            <h1>{selected.title}</h1>
            <p className="pm-feature-preview__summary">{selected.summary}</p>
            <div className="pm-feature-preview__meta">By {selected.author} · {readTime(selected)} min read · Preview draft</div>
            <div className="pm-feature-preview__actions">
              <button type="button" onClick={copyPreview}>Copy local preview link</button>
              <button type="button" onClick={() => setSelected(null)}>Browse features</button>
            </div>
            {feedback && <p role="status">{feedback}</p>}
            <div className="pm-feature-preview__body">{selected.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div>
            <div className="pm-feature-preview__tags">{selected.tags.map(tag => <span key={tag}>#{tag}</span>)}</div>
            <div className="pm-feature-preview__next">
              <span>More from Prime Media Features</span>
              <button type="button" onClick={() => setSelected(PREVIEW_FEATURE_ARTICLES[(PREVIEW_FEATURE_ARTICLES.indexOf(selected) + 1) % PREVIEW_FEATURE_ARTICLES.length])}>Next feature →</button>
            </div>
          </div>
        </article>
      ) : (
        <>
          <section className="pm-feature-preview__intro">
            <p className="pm-feature-preview__eyebrow">THE PRIME MEDIA · READING EXPERIENCE TEST</p>
            <h1>Ten feature stories. One complete publication preview.</h1>
            <p>Use this preview to test the look and feel of feature cards, category browsing, search, article typography, tags, reading time and sharing on desktop and mobile.</p>
            <div className="pm-feature-preview__count"><strong>{PREVIEW_FEATURE_ARTICLES.length}</strong><span>sample feature drafts</span><strong>{categories.length - 1}</strong><span>topic categories</span></div>
          </section>
          <section className="pm-feature-preview__filters" aria-label="Filter feature articles">
            <label><span>Search features</span><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search headlines, topics and tags" /></label>
            <div className="pm-feature-preview__categories">{categories.map(item => <button type="button" key={item} className={category === item ? 'is-active' : ''} onClick={() => setCategory(item)}>{item}</button>)}</div>
          </section>
          <section className="pm-feature-preview__grid" aria-label="Ten sample feature articles">
            {visible.map((article, index) => (
              <article className={`pm-feature-preview__card${article.featured ? ' is-featured' : ''}`} key={article.id}>
                <button type="button" className="pm-feature-preview__card-cover" data-category={article.category} onClick={() => setSelected(article)} aria-label={`Read ${article.title}`}><span>{String(index + 1).padStart(2, '0')}</span><small>{article.category}</small></button>
                <div className="pm-feature-preview__card-content">
                  <span className="pm-feature-preview__category">{article.category}</span>
                  <h2><button type="button" onClick={() => setSelected(article)}>{article.title}</button></h2>
                  <p>{article.summary}</p>
                  <div className="pm-feature-preview__card-meta">{readTime(article)} min read · {article.tags.slice(0, 2).join(' · ')}</div>
                  <button type="button" className="pm-feature-preview__read" onClick={() => setSelected(article)}>Read preview →</button>
                </div>
              </article>
            ))}
          </section>
          {visible.length === 0 && <p className="pm-feature-preview__empty">No feature drafts match those filters. Try another search or category.</p>}
          <footer className="pm-feature-preview__footer">THE PRIME MEDIA · Layout and functionality test only · Nothing on this page is published to the live article database.</footer>
        </>
      )}
    </main>
  )
}
