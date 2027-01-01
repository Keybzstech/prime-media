/** Display-only photo credit formatting. Never edit the verified media ledger,
 * article content hash, source-page URL, or original attribution. */
const tidy = value => String(value ?? '').replace(/\s+/g, ' ').trim()
const escapeRegExp = value => value.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&')
const datePattern = /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}\b/g

export function securePhotoSource(value) {
  try {
    const url = new URL(String(value || ''))
    return url.protocol === 'https:' && !url.username && !url.password && !url.port ? url.href : ''
  } catch { return '' }
}
export function photoLicenseLink(value) {
  const label = tidy(value)
  const cc = label.match(/^CC (BY(?:-SA|-NC|-NC-SA|-ND|-NC-ND)?) (\d\.\d)$/i)
  if (cc && ['1.0','2.0','2.5','3.0','4.0'].includes(cc[2])) return `https://creativecommons.org/licenses/${cc[1].toLowerCase()}/${cc[2]}/`
  if (/^CC0 1\.0$/i.test(label)) return 'https://creativecommons.org/publicdomain/zero/1.0/'
  return ''
}
export function formatArticlePhoto({ imageCaption, imageCredit, imageLicense, imageSource } = {}) {
  const credit = tidy(imageCredit), license = tidy(imageLicense)
  let full = tidy(imageCaption)
  let label = ''
  const prefix = full.match(/^(Illustrative|File|Archive) (?:photo(?:graph)?|image)\s*:\s*/i)
  if (prefix) {
    label = prefix[1][0].toUpperCase() + prefix[1].slice(1).toLowerCase() + ' photo'
    full = full.slice(prefix[0].length)
  }
  // Remove only exact duplicate, separately supplied credit tails. Other
  // creators and original source descriptions remain available in full.
  if (credit) {
    const tail = new RegExp('(?:[ .·;]+|^)(?:Photo(?:graph)?(?: credit)?\\s*:\\s*)' + escapeRegExp(credit) + '[. ]*$', 'i')
    let next
    do { next = full.replace(tail, '').trim(); if (next === full) break; full = next } while (full)
  }
  const dates = [...new Set(full.match(datePattern) || [])]
  const date = dates.length === 1 && label ? dates[0] : ''
  const limit = 145
  let summary = full
  if (full.length > limit) {
    const at = full.lastIndexOf(' ', limit)
    summary = full.slice(0, at > 0 ? at : limit).replace(/[.,:;\s]+$/, '') + '…'
  }
  return { label, date, summary, full, expandable: summary !== full, credit, license,
    licenseUrl: photoLicenseLink(license), sourceUrl: securePhotoSource(imageSource) }
}
