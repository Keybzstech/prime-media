// Pure XML generators for the public, publication-filtered build catalogue.
import { sectionPath, NEWS_SECTIONS, editionDate, editionPath } from './publicDiscovery.mjs'
import { isWebsiteTestArticle } from './publicPresentation.mjs'
import { articlePath } from './publicRoutes.mjs'
import { publicSummary } from './publicArticleContent.mjs'
const xml = value => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;')
const date = value => {
  if (!value) return ''
  const parsed = new Date(value)
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : ''
}
const header = '<?xml version="1.0" encoding="UTF-8"?>\n'
const validSlug = a => String(a.slug || a.id || '').trim() && !/[\\/]/.test(String(a.slug || a.id))
export const PUBLIC_PAGES = ['/', ...NEWS_SECTIONS.slice(1).map(sectionPath), '/edition/', '/about/', '/editorial-standards/', '/corrections/', '/contact/', '/privacy/', '/contributors/', '/advertise/']

export function buildPublicCatalogue(rows, origin, now = new Date()) {
  const base = new URL(origin).origin
  if (!base.startsWith('https://')) throw new Error('Sitemap origin must use HTTPS')
  const unique = new Map()
  for (const a of rows) {
    // Recheck status when provided. The caller also queries only public, published rows.
    if ((a.status !== undefined && a.status !== 'published') || (a.is_public !== undefined && a.is_public !== true) || !validSlug(a)) continue
    const published = date(a.published_at || a.datePublished || a.date)
    if (!published || Date.parse(published) > +now) continue
    const url = base + articlePath(a)
    if (!unique.has(url)) unique.set(url, { ...a, url, published, modified:date(a.updated_at || a.dateModified) })
  }
  const items = [...unique.values()].sort((a,b) => b.published.localeCompare(a.published))
  const editionDates = [...new Set(items
    .filter(item => !isWebsiteTestArticle(item))
    .map(item => editionDate(item.published))
    .filter(Boolean))]
    .sort()
    .reverse()
  const editionPages = editionDates.map(value => ({url:base+editionPath(value)}))
  const locations = [...PUBLIC_PAGES.map(p => ({url:base+p})),...editionPages,...items]
  // Split automatically before the protocol's 50,000-URL limit.
  const chunks = []
  for (let offset=0; offset<locations.length; offset+=45000) {
    chunks.push(header + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + locations.slice(offset,offset+45000).map(a => '<url><loc>'+xml(a.url)+'</loc>'+(a.modified ? '<lastmod>'+xml(a.modified)+'</lastmod>' : '')+'</url>').join('\n')+'\n</urlset>')
  }
  const files = {}
  if (chunks.length === 1) files['sitemap.xml'] = chunks[0]
  else {
    chunks.forEach((content,index) => {files['sitemap-'+(index+1)+'.xml']=content})
    files['sitemap.xml']=header+'<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+chunks.map((_,i)=>'<sitemap><loc>'+xml(base+'/sitemap-'+(i+1)+'.xml')+'</loc></sitemap>').join('')+'</sitemapindex>'
  }
  const recent = items.filter(a => +now - Date.parse(a.published) <= 48*60*60*1000)
  const newsXml = group => header+'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">\n'+group.map(a => '<url><loc>'+xml(a.url)+'</loc><news:news><news:publication><news:name>THE PRIME MEDIA</news:name><news:language>en</news:language></news:publication><news:publication_date>'+xml(a.published)+'</news:publication_date><news:title>'+xml(a.title)+'</news:title></news:news></url>').join('\n')+'\n</urlset>'
  if (recent.length <= 1000) files['news-sitemap.xml']=newsXml(recent)
  else {
    const names=[]
    for (let offset=0;offset<recent.length;offset+=1000) {
      const name='news-sitemap-'+(offset/1000+1)+'.xml'
      files[name]=newsXml(recent.slice(offset,offset+1000)); names.push(name)
    }
    files['news-sitemap.xml']=header+'<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+names.map(name=>'<sitemap><loc>'+xml(base+'/'+name)+'</loc></sitemap>').join('')+'</sitemapindex>'
  }
  files['feed.xml']=header+'<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>THE PRIME MEDIA</title><link>'+xml(base+'/')+'</link><description>Published headlines and summaries from Prime Media.</description><language>en-ke</language><atom:link href="'+xml(base+'/feed.xml')+'" rel="self" type="application/rss+xml"/>'+items.slice(0,50).map(a=>'<item><title>'+xml(a.title)+'</title><link>'+xml(a.url)+'</link><guid isPermaLink="true">'+xml(a.url)+'</guid><description>'+xml(publicSummary(a.summary))+'</description><pubDate>'+new Date(a.published).toUTCString()+'</pubDate></item>').join('')+'</channel></rss>'
  files['robots.txt']='User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /staff/\nSitemap: '+base+'/sitemap.xml\nSitemap: '+base+'/news-sitemap.xml\n'
  return files
}
