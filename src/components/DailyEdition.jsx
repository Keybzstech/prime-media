import { articlePath } from '../lib/publicRoutes.mjs'
import { availableEditions, editionDate, editionStories } from '../lib/publicDiscovery.mjs'
import ArticlePhoto from './ArticlePhoto.jsx'
import { formatPublishedDate } from '../lib/articlePresentation.mjs'

export default function DailyEdition({articles, date, loading, onDate, onOpen}) {
  const dates = availableEditions(articles)
  const selectedDate = date || dates[0] || editionDate()
  const stories = editionStories(articles, selectedDate)
  const label = new Date(selectedDate + 'T12:00:00Z').toLocaleDateString('en-KE', {timeZone:'Africa/Nairobi',weekday:'long',day:'numeric',month:'long',year:'numeric'})
  return <section className="daily-edition" aria-labelledby="edition-title">
    <div className="edition-controls">
      <label htmlFor="edition-date">Edition archive</label>
      <select id="edition-date" value={selectedDate} onChange={e => onDate(e.target.value)}>
        {[...new Set([selectedDate, ...dates])].sort().reverse().map(value => <option key={value} value={value}>{value}</option>)}
      </select>
      <button className="primary-button" disabled={!stories.length} onClick={() => window.print()}>Print / Save as PDF</button>
    </div>
    <header className="edition-masthead">
      <p>THE PRIME MEDIA</p><h1 id="edition-title">Daily ePaper</h1>
      <div>{label} · East Africa Time · {stories.length} {stories.length === 1 ? 'story' : 'stories'}</div>
      <p>Headlines and summaries from this day's published reporting. Select a headline for the full article.</p>
    </header>
    {loading ? <p role="status">Loading published stories…</p> : !stories.length ? <p>No published stories for this edition. Choose another available date.</p> :
      <div className="edition-stories">{stories.map(story => <article key={story.id}>
        <span className="category-label">{story.category}</span>
        <h2><a href={articlePath(story)} onClick={event => onOpen(event, story)}>{story.title}</a></h2>
        <p className="edition-meta">{story.author} · {formatPublishedDate(story.datePublished || story.date)}</p>
        {story.image && <ArticlePhoto article={story} />}
        {story.summary && <p>{story.summary}</p>}
        <a className="edition-story-link" href={articlePath(story)} onClick={event => onOpen(event, story)}>Read full article</a>
        <span className="edition-print-link">{typeof window !== 'undefined' ? window.location.origin : ''}{articlePath(story)}</span>
      </article>)}</div>}
  </section>
}
