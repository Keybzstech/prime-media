/**
 * Display a single clear publication date and time in the newsroom's
 * East Africa time zone. Invalid/missing timestamps are not fabricated.
 */
export function formatPublishedDate(value, locale = 'en-KE', timeZone = 'Africa/Nairobi') {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
    timeZoneName: 'short'
  }).format(date)
}
