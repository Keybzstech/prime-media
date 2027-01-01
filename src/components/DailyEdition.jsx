import { articlePath } from '../lib/publicRoutes.mjs'
import { availableEditions, editionDate, editionStories } from '../lib/publicDiscovery.mjs'
import { formatPublishedDate } from '../lib/articlePresentation.mjs'
import { getPublicArticleHeadline, isWebsiteTestArticle } from '../lib/publicPresentation.mjs'
import ArticlePhoto from './ArticlePhoto.jsx'

export default function DailyEdition({ articles = [], date = '', loading = false, onDate, onOpen, onBack }) {
  // Internal website-test stories must never appear in the public ePaper.
  const publicArticles = articles.filter(article => !isWebsiteTestArticle(article))
  const dates = availableEditions(publicArticles)
  const selectedDate = date || dates[0] || editionDate()
  const stories = editionStories(publicArticles, selectedDate)
  const label = new Date(`${selectedDate}T12:00:00Z`).toLocaleDateString('en-KE', {
    timeZone: 'Africa/Nairobi',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  })

  return (
    <div className="edition-page">
      <section className="daily-edition" aria-labelledby="edition-title">
        <div className="edition-controls">
          <label htmlFor="edition-date">Edition archive</label>
          <select
            id="edition-date"
            value={selectedDate}
            onChange={event => onDate?.(event.target.value)}
            disabled={!dates.length}
          >
            {[...new Set([selectedDate, ...dates])].sort().reverse().map(value => (
              <option key={value} value={value}>
                {new Date(`${value}T12:00:00Z`).toLocaleDateString('en-KE', {
                  timeZone: 'Africa/Nairobi', day: 'numeric', month: 'short', year: 'numeric'
                })}
              </option>
            ))}
          </select>
          <button className="primary-button" type="button" disabled={!stories.length} onClick={() => window.print()}>
            Print / Save as PDF
          </button>
        </div>

        <header className="edition-masthead">
          <p>THE PRIME MEDIA</p>
          <h1 id="edition-title">Daily ePaper</h1>
          <div>{label} · East Africa Time · {stories.length} {stories.length === 1 ? 'story' : 'stories'}</div>
          <p>Headlines and summaries from this day’s published reporting. Select a headline to read the full article.</p>
        </header>

        {loading ? (
          <p className="edition-empty-state" role="status">Loading published stories…</p>
        ) : !stories.length ? (
          <div className="edition-empty-state" role="status">
            <h2>No stories in this edition</h2>
            <p>Choose another available date or return to the latest news.</p>
            <button className="primary-button" type="button" onClick={onBack}>Browse latest news</button>
          </div>
        ) : (
          <div className="edition-stories">
            {stories.map(story => (
              <article key={story.id}>
                <span className="category-label">{story.category}</span>
                <h2>
                  <a href={articlePath(story)} onClick={event => onOpen?.(event, story)}>
                    {getPublicArticleHeadline(story)}
                  </a>
                </h2>
                <p className="edition-meta">
                  {story.author ? `By ${story.author} · ` : ''}
                  {formatPublishedDate(story.datePublished || story.date)}
                </p>
                {story.image && <ArticlePhoto article={story} />}
                {story.summary && <p>{story.summary}</p>}
                <a className="edition-story-link" href={articlePath(story)} onClick={event => onOpen?.(event, story)}>
                  Read full article
                </a>
                <span className="edition-print-link">
                  {typeof window !== 'undefined' ? window.location.origin : ''}{articlePath(story)}
                </span>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
