const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024
const MAX_EXPANDED_BYTES = 100 * 1024 * 1024
const MAX_ENTRIES = 100
const SUPPORTED = /\.(docx|txt|md|html?)$/i

function decode(bytes) { return new TextDecoder('utf-8', { fatal: false }).decode(bytes) }
function escapeHtml(value) {
  return String(value || '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

export function articleFromText(value, filename = 'article.txt') {
  const source = String(value || '').replace(/\r\n?/g, '\n').trim()
  if (!source) return null
  const ext = filename.toLowerCase().split('.').pop()
  let title = filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()
  let body = source
  if (ext === 'html' || ext === 'htm') {
    const doc = new DOMParser().parseFromString(source, 'text/html')
    title = doc.querySelector('h1')?.textContent?.trim() || doc.querySelector('title')?.textContent?.trim() || title
    const main = doc.querySelector('article, main') || doc.body
    body = Array.from(main.querySelectorAll('p,h2,h3,blockquote,li')).map(node => {
      const text = node.textContent.trim()
      if (!text) return ''
      const tag = node.tagName.toLowerCase()
      return tag === 'h2' || tag === 'h3' ? `<${tag}>${escapeHtml(text)}</${tag}>` : `<p>${escapeHtml(text)}</p>`
    }).filter(Boolean).join('\n')
  } else {
    const lines = source.split('\n')
    const first = lines.findIndex(line => line.trim())
    if (first >= 0 && lines[first].trim().length <= 180) {
      title = lines[first].replace(/^#+\s*/, '').trim()
      lines.splice(first, 1)
      body = lines.join('\n').trim()
    }
    body = body.split(/\n\s*\n/).filter(Boolean)
      .map(part => `<p>${escapeHtml(part.trim()).replaceAll('\n', '<br>')}</p>`).join('\n')
  }
  const cleanTitle = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 180)
  const cleanBody = String(body || '').trim()
  if (!cleanTitle || !cleanBody) return null
  return { title: cleanTitle, summary: '', body: cleanBody, category: 'News', author_name: '', tags: [] }
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser does not support ZIP decompression. Use a current Chrome or Edge browser.')
  let stream
  try { stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')) }
  catch { throw new Error('Could not decompress this ZIP entry. Re-save the archive using standard ZIP compression.') }
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function readZipEntries(buffer, supportedOnly = true) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer)
  let eocd = -1
  for (let i = bytes.length - 22, min = Math.max(0, bytes.length - 65557); i >= min; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('The selected file is not a valid ZIP archive.')
  const count = view.getUint16(eocd + 10, true), centralOffset = view.getUint32(eocd + 16, true)
  if (count > MAX_ENTRIES) throw new Error(`ZIP contains too many files (maximum ${MAX_ENTRIES}).`)
  const decoder = new TextDecoder(), entries = []
  let cursor = centralOffset, expanded = 0
  for (let i = 0; i < count; i++) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error('ZIP directory is damaged.')
    const flags = view.getUint16(cursor + 8, true)
    const method = view.getUint16(cursor + 10, true), compressedSize = view.getUint32(cursor + 20, true)
    const uncompressedSize = view.getUint32(cursor + 24, true), nameLength = view.getUint16(cursor + 28, true)
    const extraLength = view.getUint16(cursor + 30, true), commentLength = view.getUint16(cursor + 32, true)
    const localOffset = view.getUint32(cursor + 42, true)
    if (flags & 1) throw new Error('Password-protected ZIP files are not supported. Remove the password and retry.')
    if ([compressedSize, uncompressedSize, localOffset].includes(0xffffffff)) throw new Error('ZIP64 archives are not supported; create a standard ZIP archive.')
    const name = decoder.decode(bytes.slice(cursor + 46, cursor + 46 + nameLength))
    cursor += 46 + nameLength + extraLength + commentLength
    if (uncompressedSize > MAX_EXPANDED_BYTES || (expanded += uncompressedSize) > MAX_EXPANDED_BYTES) throw new Error('ZIP expands beyond the 100 MB safety limit.')
    if ((supportedOnly && !SUPPORTED.test(name)) || name.includes('__MACOSX/')) continue
    if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error(`ZIP entry is damaged: ${name}`)
    const localNameLength = view.getUint16(localOffset + 26, true), localExtraLength = view.getUint16(localOffset + 28, true)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const compressed = bytes.slice(dataStart, dataStart + compressedSize)
    let content
    if (method === 0) content = compressed
    else if (method === 8) content = await inflateRaw(compressed)
    else throw new Error(`Unsupported ZIP compression method for ${name}.`)
    if (content.length !== uncompressedSize) throw new Error(`ZIP entry size check failed: ${name}`)
    entries.push({ name, content })
  }
  return entries
}

function decodeXmlText(value) {
  return String(value || '').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity) => {
    const key = entity.toLowerCase()
    if (key === 'amp') return '&'
    if (key === 'lt') return '<'
    if (key === 'gt') return '>'
    if (key === 'quot') return '"'
    if (key === 'apos') return "'"
    const code = key.startsWith('#x') ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10)
    return Number.isFinite(code) ? String.fromCodePoint(code) : match
  })
}

function docxToArticle(xml, filename) {
  if (!/<w:document\b/.test(xml) || !/<w:body\b/.test(xml)) throw new Error(`Could not read Word document: ${filename}`)
  const paragraphs = Array.from(xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g))
  const blocks = []
  let title = filename.replace(/\.docx$/i, '').replace(/[_-]+/g, ' ')
  for (const match of paragraphs) {
    const fragment = match[1]
    const text = Array.from(fragment.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g))
      .map(part => decodeXmlText(part[1])).join('').trim()
    if (!text) continue
    const style = fragment.match(/<w:pStyle\b[^>]*w:val=["']([^"']+)["']/i)?.[1] || ''
    if (!blocks.length && /^Title$/i.test(style)) { title = text; continue }
    blocks.push(/^Heading[23]$/i.test(style) ? `<h2>${escapeHtml(text)}</h2>` : `<p>${escapeHtml(text)}</p>`)
  }
  if (!blocks.length) throw new Error(`Word document has no readable article paragraphs: ${filename}`)
  return { title: title.slice(0, 180), summary: '', body: blocks.join('\n'), category: 'News', author_name: '', tags: [] }
}

async function readZipEntriesFromDocx(content) {
  const buffer = content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength)
  const entries = await readZipEntries(buffer, false)
  const document = entries.find(entry => /(^|\/)word\/document\.xml$/i.test(entry.name))
  if (!document) throw new Error('A DOCX archive is missing word/document.xml.')
  return decode(document.content)
}

export async function readBulkArticleArchive(file) {
  if (!file || file.size < 1 || file.size > MAX_ARCHIVE_BYTES) throw new Error('Choose a non-empty ZIP archive up to 50 MB.')
  const entries = await readZipEntries(await file.arrayBuffer())
  const articles = []
  for (const entry of entries) {
    if (/\.docx$/i.test(entry.name)) articles.push(docxToArticle(await readZipEntriesFromDocx(entry.content), entry.name))
    else {
      const article = articleFromText(decode(entry.content), entry.name)
      if (article) articles.push(article)
    }
  }
  return articles
}


const MAX_SINGLE_FILE_BYTES = 20 * 1024 * 1024
const SINGLE_FILE_SUPPORTED = /\.(docx|txt|md|html?)$/i

/** Read one supported article document for import as an unpublished draft. */
export async function readArticleFile(file) {
  if (!file || typeof file.name !== 'string' || !SINGLE_FILE_SUPPORTED.test(file.name)) {
    throw new Error('Choose a DOCX, TXT, Markdown or HTML article file.')
  }
  if (!Number.isFinite(file.size) || file.size < 1 || file.size > MAX_SINGLE_FILE_BYTES) {
    throw new Error('Article file must be non-empty and no larger than 20 MB.')
  }

  const ext = file.name.toLowerCase().split('.').pop()
  if (ext === 'docx') {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const xml = await readZipEntriesFromDocx(bytes)
    return docxToArticle(xml, file.name)
  }

  const text = decode(new Uint8Array(await file.arrayBuffer()))
  const article = articleFromText(text, file.name)
  if (!article) throw new Error('The selected file does not contain readable article content.')
  return article
}
