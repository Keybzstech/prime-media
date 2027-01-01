/**
 * Builds transparent reader-trend rankings from public engagement rows.
 * Only actual likes and approved comments are counted; no synthetic metrics.
 */
function countRowsByArticle(rows = []) {
  const counts = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    const id = String(row?.article_id ?? '').trim()
    if (!id) continue
    counts.set(id, (counts.get(id) || 0) + 1)
  }
  return counts
}

function publishedTime(article) {
  const raw = article?.datePublished || article?.date || article?.published_at
  const value = raw ? new Date(raw).getTime() : 0
  return Number.isFinite(value) ? value : 0
}

export function buildReaderTrendData(articles = [], likeRows = [], approvedCommentRows = [], limit = 5) {
  const likes = countRowsByArticle(likeRows)
  const comments = countRowsByArticle(approvedCommentRows)
  return (Array.isArray(articles) ? articles : [])
    .filter(article => article && article.id != null)
    .map(article => {
      const id = String(article.id)
      const likeCount = likes.get(id) || 0
      const commentCount = comments.get(id) || 0
      return {
        article,
        likeCount,
        commentCount,
        engagementCount: likeCount + commentCount
      }
    })
    .filter(item => item.engagementCount > 0)
    .sort((a, b) =>
      b.engagementCount - a.engagementCount ||
      b.commentCount - a.commentCount ||
      publishedTime(b.article) - publishedTime(a.article)
    )
    .slice(0, Math.max(0, limit))
}

export function buildMostDiscussedData(articles = [], approvedCommentRows = [], limit = 5) {
  const comments = countRowsByArticle(approvedCommentRows)
  return (Array.isArray(articles) ? articles : [])
    .filter(article => article && article.id != null)
    .map(article => ({
      article,
      commentCount: comments.get(String(article.id)) || 0
    }))
    .filter(item => item.commentCount > 0)
    .sort((a, b) =>
      b.commentCount - a.commentCount ||
      publishedTime(b.article) - publishedTime(a.article)
    )
    .slice(0, Math.max(0, limit))
}
