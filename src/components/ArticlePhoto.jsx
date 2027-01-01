import { formatArticlePhoto } from '../lib/photoPresentation.mjs'

export default function ArticlePhoto({ article }) {
  if (!article?.image) return null
  const photo = formatArticlePhoto(article)
  const hasInfo = photo.summary || photo.label || photo.credit || photo.license || photo.sourceUrl
  return (
    <figure className="article-photo">
      <img className="hero-image" src={article.image} alt={article.imageAlt || article.title || 'Article photograph'} loading="eager" decoding="async" />
      {hasInfo && <figcaption className="article-photo-caption">
        {(photo.label || photo.date) && <div className="photo-context">
          {photo.label && <span className="photo-type">{photo.label}</span>}
          {photo.date && <span>{photo.date}</span>}
        </div>}
        {photo.summary && <div className="photo-description">{photo.summary}</div>}
        {(photo.credit || photo.license || photo.sourceUrl) && <div className="photo-attribution">
          {photo.credit && <span>Photo: {photo.credit}</span>}
          {photo.license && (photo.licenseUrl
            ? <a href={photo.licenseUrl} target="_blank" rel="noopener noreferrer">{photo.license}</a>
            : <span>{photo.license}</span>)}
          {photo.sourceUrl && <a href={photo.sourceUrl} target="_blank" rel="noopener noreferrer">Image source</a>}
        </div>}
        {photo.expandable && <details className="photo-details">
          <summary>Full photo caption</summary>
          <div>{photo.full}</div>
        </details>}
      </figcaption>}
    </figure>
  )
}
