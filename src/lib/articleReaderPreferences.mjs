export const DEFAULT_READER_FONT_SIZE = 18
export const MIN_READER_FONT_SIZE = 16
export const MAX_READER_FONT_SIZE = 22

export function normalizeReaderFontSize(value) {
  if (value === null || value === undefined || String(value).trim() === '') {
    return DEFAULT_READER_FONT_SIZE
  }
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return DEFAULT_READER_FONT_SIZE
  return Math.min(MAX_READER_FONT_SIZE, Math.max(MIN_READER_FONT_SIZE, Math.round(parsed)))
}

export function createArticleHeadingId(text, index = 0) {
  const slug = String(text ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72)
  return `article-section-${slug || Math.max(1, Number(index) + 1)}`
}
