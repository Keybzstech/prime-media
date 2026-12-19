import {newsPhotoQueries} from '../../supabase/functions/_shared/photoQueryPlan.mjs'
// THE PRIME MEDIA — Phase 18E: multi-source research, publisher rights controls and original Qwen reporting
// RSS sources, secure fetching, private editorial review, and approved-to-draft conversion.
// The database conversion function creates only unpublished website drafts; it never publishes.
import { lazy, Suspense, useCallback, useEffect, useState, useRef, useMemo } from 'react'
import { supabase } from '../supabaseClient'
import { BUCKET, TABLE, mediaPhoto } from './PrimeMediaLibrary.mjs'
import { detectLocalModels } from './PrimeEditorialEngine.mjs'
import * as batchEngine from './PrimeEditorialEngine.mjs'
import { runEditorialBatch } from './PrimeBatchEditorial.mjs'
import { loadEditorialBatchProgress, persistEditorialBatchProgress, hasResumableEditorialBatch } from './PrimeBatchPersistence.mjs'
import { analyzeStories, suggestedCategory } from './PrimeStoryIntelligence.mjs'
import { ARTICLE_CATEGORIES } from '../lib/primeCategories.mjs'
import { screenResearchEvidence, fingerprintResearchText } from './PrimeResearchIntegrity.mjs'
import PrimeProductionStages from './PrimeProductionStages.jsx'
import PrimeSavedResearchDesk from './PrimeSavedResearchDesk.jsx'
import { QUEUE_PAGE_SIZE, QUEUE_STAGES, applyQueueStage, applyQueueSearch, coverageDesk, storyStage } from './PrimeNewsroomStages.mjs'
import './PrimeNewsroomStages.css'

const PrimeImageDiscovery = lazy(() => import('./PrimeImageDiscovery.jsx'))
const PrimeArticleCanvas = lazy(() => import('./PrimeArticleCanvas.jsx'))
const PrimeEditorialPipeline = lazy(() => import('./PrimeEditorialPipeline.jsx'))
const LocalAIWorkerManager = lazy(() => import('./LocalAIWorkerManager.jsx'))

const lazyPanelFallback = (label) => (
  <div role="status" aria-live="polite" style={{
    padding: 12, border: '1px solid #dbe3ee', borderRadius: 10,
    color: '#475569', background: '#f8fafc', fontSize: 13
  }}>
    Loading {label}…
  </div>
)

const DEFAULT_EDITOR_TOOLS = {
  processing: true,
  quillbot: true,
  stealthwriter: true,
  imageSuggestions: true,
  verifiedLinks: true,
  seo: false
}

const QUEUE_FIELDS = 'id,source_id,source_name,title,original_url,source_excerpt,source_full_text,source_images,photo_discovery,full_text_permission,image_permission,source_published_at,fetched_at,review_status,research_status,attribution_text,rewritten_draft,review_notes,reviewed_at,published_article_id,selected_media_id'

const TOOL_SETTINGS_KEY = 'prime-media-editor-tools-v2-no-seo'

function getEditorTools() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(TOOL_SETTINGS_KEY) || '{}')
    return { ...DEFAULT_EDITOR_TOOLS, ...Object.fromEntries(
      Object.entries(saved).filter(([key, value]) => key in DEFAULT_EDITOR_TOOLS && typeof value === 'boolean')
    ) }
  } catch {
    return { ...DEFAULT_EDITOR_TOOLS }
  }
}

function buildResearchPack(item) {
  const headline = String(item.title || '').trim()
  const excerpt = String(item.source_excerpt || '').trim()
  const originalUrl = String(item.original_url || '').trim()
  const sourceName = String(item.source_name || '').trim()
  const date = item.source_published_at ? new Date(item.source_published_at).toLocaleDateString() : 'Verify publication date'
  return [
    `WORKING HEADLINE: ${headline || '[write a factual headline]'}`,
    '',
    'SOURCE MATERIAL — FOR VERIFICATION, NOT FOR REPUBLICATION:',
    `Publisher: ${sourceName || 'Check source'}`,
    `Source date: ${date}`,
    `Original link: ${originalUrl || '[missing original source]'}`,
    `RSS excerpt: ${excerpt || '[no excerpt supplied]'}`,
    '',
    'ORIGINAL ARTICLE — EDIT AND VERIFY BEFORE SAVING:',
    '[Lead: explain what is independently confirmed; do not infer facts from the headline.]',
    '',
    '[Main body: explain verified who / what / where / when; add context from corroborating sources.]',
    '',
    '[Why this matters: provide useful background or original reporting, with citations.]',
    '',
    '[What happens next: add only confirmed developments, clearly distinguish uncertainty.]',
    '',
    'SOURCE COMPARISON MATRIX (fill only after checking each source):',
    'Claim | Independent source URL | Date checked | Confirmed / disputed / unresolved',
    '[Add one row per material factual claim; no unsupported entries.]',
    '',
    'STORY QUALITY GATES:',
    '[ ] Distinguish confirmed reporting, allegations and unknowns',
    '[ ] Verify dates, people, figures and quotations against primary documents',
    '[ ] Avoid repeating one source as if independently corroborated',
    '[ ] Assess whether story adds useful context beyond the source summary',
    '',
    'VERIFICATION CHECKLIST:',
    '[ ] Claims checked against original and an independent reliable source where available',
    '[ ] Source rights and quotation permissions checked',
    '[ ] Original link and source attribution retained',
    '[ ] Editorial value beyond a paraphrase confirmed',
    '[ ] Featured image rights, relevance and credit verified',
    '',
    'Image plan: [Choose relevant licensed photograph / original artwork, record source link, author and rights]',
    'Final handoff: [Replace this research outline with a complete original article, then save as pending]'
  ].join('\n')
}

function buildArticleTemplate(item, useLinks) {
  const source = String(item.original_url || '').trim()
  return [
    String(item.title || 'Draft headline'),
    '',
    'Lead — summarize only independently verified facts:',
    '',
    'What happened',
    '',
    'Why it matters',
    '',
    'What happens next',
    '',
    useLinks && source ? `Original source to verify: ${source}` : '',
  ].filter((line, index, lines) => line || index < lines.length - 1).join('\n')
}

// Local, deterministic editorial completeness screening. This is not fact-checking.
function inspectDraft(text, item, extras = {}) {
  const body = String(text || '').trim()
  const words = body ? body.split(/\s+/).filter(Boolean).length : 0
  const issues = []
  if (words < 180) issues.push('Article is short: add verified context where supported (target 180+ words).')
  if (words > 1800) issues.push('Article is long: check structure and remove repeated information.')
  if (!/[.!?][\s\n]/.test(body) && words > 25) issues.push('Check sentence structure and punctuation.')
  if (/\[[^\]]*(lead|main body|why this matters|what happens next|editor to write|check source)/i.test(body) || /SOURCE MATERIAL — FOR VERIFICATION/i.test(body)) {
    issues.push('Research-pack placeholders remain; replace them with original reporting.')
  }
  if (!String(item.original_url || '').startsWith('https://')) issues.push('Original source HTTPS link is missing.')
  if (!String(item.attribution_text || '').trim()) issues.push('Source attribution is missing from the import.')
  if (!/https:\/\/\S+/.test(body)) issues.push('Check whether citations to supporting sources should be included.')
  return { words, issues }
}


function getResearchEvidence(item, researchGate, sourcePaste) {
  const gatedText = String(researchGate?.[item.id]?.text || '').trim()
  if (gatedText) {
    return {
      text: gatedText,
      origin: researchGate[item.id]?.ready === true
        ? 'Server research pack (research gate passed)'
        : 'Server research response (research gate held)'
    }
  }
  const pastedText = String(sourcePaste?.[item.id] || '').trim()
  if (pastedText) return { text: pastedText, origin: 'Editor-supplied reference text' }
  if (String(item.full_text_permission || '').trim().toLowerCase() === 'approved' &&
      String(item.source_full_text || '').trim()) {
    return { text: String(item.source_full_text), origin: 'Original source text marked approved in the record' }
  }
  const excerpt = String(item.source_excerpt || '').trim()
  return excerpt ? { text: excerpt, origin: 'RSS excerpt only — limited evidence' } : { text: '', origin: 'No research text available' }
}

// WEBSITE BOT TEXT UTILITIES — START
// Pure, client-side processing. Never fetches a URL, verifies a claim or calls an AI website.
const TRACKING_QUERY_KEYS = new Set([
  'fbclid', 'gclid', 'dclid', 'gbraid', 'wbraid', 'msclkid',
  'igshid', 'mc_cid', 'mc_eid', '_hsenc', '_hsmi', 'vero_id',
  'yclid', 'twclid', 'srsltid'
])

function removeTrackingFromArticleUrl(rawUrl) {
  try {
    const url = new URL(rawUrl)
    if (!['http:', 'https:'].includes(url.protocol)) return { url: rawUrl, removed: 0 }
    let removed = 0
    for (const name of Array.from(url.searchParams.keys())) {
      const lower = name.toLowerCase()
      if (lower.startsWith('utm_') || TRACKING_QUERY_KEYS.has(lower)) {
        removed += url.searchParams.getAll(name).length
        url.searchParams.delete(name)
      }
    }
    return { url: removed ? url.toString() : rawUrl, removed }
  } catch {
    return { url: rawUrl, removed: 0 }
  }
}

function trimLinkPunctuation(matched) {
  // Keep ordinary sentence punctuation outside the URL. Preserve balanced parentheses.
  let link = matched
  let suffix = ''
  while (/[.,;:!?]$/.test(link)) {
    suffix = link.slice(-1) + suffix
    link = link.slice(0, -1)
  }
  while (link.endsWith(')') && (link.match(/\)/g) || []).length > (link.match(/\(/g) || []).length) {
    suffix = ')' + suffix
    link = link.slice(0, -1)
  }
  return { link, suffix }
}

function prepareWebsiteBotDraft(text, sourceUrl = '') {
  const original = String(text || '')
  const normalized = original.replace(/\r\n?/g, '\n')
    .split('\n').map(line => line.replace(/[\t ]+$/g, '')).join('\n')
    .replace(/\n{4,}/g, '\n\n\n').trim()
  let removedTrackingParameters = 0
  const links = []
  const finalText = normalized.replace(/https?:\/\/[^\s<>"'`]+/gi, match => {
    const { link, suffix } = trimLinkPunctuation(match)
    const result = removeTrackingFromArticleUrl(link)
    removedTrackingParameters += result.removed
    let hostname = ''
    try { hostname = new URL(result.url).hostname } catch { /* Report but never follow invalid URLs. */ }
    links.push({ original: link, cleaned: result.url, domain: hostname, removed: result.removed, insecure: /^http:\/\//i.test(link) })
    return result.url + suffix
  })
  const wordCount = finalText ? (finalText.match(/\S+/g) || []).length : 0
  const distinctDomains = new Set(links.map(link => link.domain).filter(Boolean)).size
  const insecureLinks = links.filter(link => link.insecure).length
  const sourceFound = sourceUrl ? finalText.includes(String(sourceUrl)) : null
  return {
    original,
    cleaned: finalText,
    changed: finalText !== original,
    words: wordCount,
    paragraphCount: finalText ? finalText.split(/\n\s*\n/).filter(Boolean).length : 0,
    links,
    distinctDomains,
    insecureLinks,
    removedTrackingParameters,
    sourceFound,
    // Informational only: check facts, rights and links outside this local processor.
    checks: [
      ...(insecureLinks ? [`${insecureLinks} HTTP link(s) should be reviewed for a secure HTTPS destination.`] : []),
      ...(removedTrackingParameters ? [`${removedTrackingParameters} tracking parameter(s) can be removed from the working article.`] : []),
      ...(!sourceUrl ? ['The imported article has no original source URL.'] : []),
      ...(wordCount && wordCount < 180 ? ['Draft is under 180 words. Add verified context if appropriate.'] : []),
    ]
  }
}
// WEBSITE BOT TEXT UTILITIES — END

// SOURCE REFERENCE EXTRACTION — START
// Handles pasted plain text/Markdown and approved source text already collected by the backend.
// Does not fetch third-party websites, paraphrase text, approve reuse, or write to the database.
function extractSourceArticle(raw, headline = '', originalUrl = '') {
  const input = String(raw || '').replace(/\r\n?/g, '\n').trim()
  if (!input) return { original: input, cleaned: '', words: 0, paragraphs: 0, links: [], relatedLinesRemoved: 0, notices: ['No source text is available. Paste the article here or retrieve permitted full text through the backend.'] }
  if (/SOURCE MATERIAL — FOR VERIFICATION|ORIGINAL ARTICLE — EDIT AND VERIFY|SOURCE COMPARISON MATRIX/i.test(input)) {
    return { original: input, cleaned: '', words: 0, paragraphs: 0, links: [], relatedLinesRemoved: 0, notices: ['This is a research template, not the article itself. Paste the original article text, not the template.'] }
  }
  const output = []
  const lines = input.split('\n')
  let inRelatedBlock = false
  let removed = 0
  let metadataRemoved = 0
  const isRelatedHeading = text => /^(?:#{1,6}\s*)?(?:also\s+read|related\s+(?:articles|stories|news)|read\s+also)\s*:?\s*$/i.test(text.replace(/\*\*/g, '').trim())
  const isRelatedEntry = text => /^(?:[-*+]\s+|\d+[.)]\s+|\[|!\[|<a\s|https?:\/\/)/i.test(text) || /\[image\]\(https?:\/\//i.test(text)
  const normalizedHeadline = String(headline || '').replace(/\W+/g, ' ').trim().toLowerCase()
  for (const sourceLine of lines) {
    const trimmed = sourceLine.trim()
    if (isRelatedHeading(trimmed)) { inRelatedBlock = true; removed++; continue }
    if (inRelatedBlock) {
      if (!trimmed) continue
      // Related-story cards normally contain bullet links, duplicate title links,
      // image URLs and indentations. A full prose sentence resumes the story.
      if (isRelatedEntry(trimmed) || /^\(\[image\]/i.test(trimmed)) { removed++; continue }
      const words = trimmed.replace(/[*_#]/g, '').split(/\s+/).filter(Boolean)
      const proseLine = trimmed.replace(/^\*\*|\*\*$/g, '').trim()
      const prose = words.length >= 8 && /[.!?][\"”']?\s*$/.test(proseLine)
      if (!prose) { removed++; continue }
      inRelatedBlock = false
    }
    if (/^(?:seo headline|meta description|suggested working seo title)\s*:/i.test(trimmed)) { metadataRemoved++; continue }
    if (/^\[(?:Lead|Main body|Why this matters|What happens next)\s*:/i.test(trimmed)) { metadataRemoved++; continue }
    if (/^Final handoff:|^Image plan:\s*\[/i.test(trimmed)) { metadataRemoved++; continue }
    const plainHeading = trimmed.replace(/^#{1,6}\s*/, '').replace(/^\*\*|\*\*$/g, '').replace(/\W+/g, ' ').trim().toLowerCase()
    if (normalizedHeadline && plainHeading === normalizedHeadline && output.filter(Boolean).length === 0) continue
    // The source may have put every article paragraph in **bold**. That markup
    // is not treated as an editorial formatting instruction.
    const line = /^\*\*[^\n]+\*\*$/.test(trimmed) ? trimmed.slice(2, -2) : sourceLine.trimEnd()
    output.push(line)
  }
  const assembled = output.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  const processed = prepareWebsiteBotDraft(assembled, originalUrl)
  const notices = [
    ...(removed ? [`Removed ${removed} related-story heading/link lines from the source reference.`] : []),
    ...(metadataRemoved ? [`Excluded ${metadataRemoved} template/metadata lines from the article body.`] : []),
    ...(processed.removedTrackingParameters ? [`Cleaned ${processed.removedTrackingParameters} tracking query parameter(s).`] : []),
    ...(processed.words < 80 ? ['Only a short excerpt is available. This is not enough to produce a complete article without more verified reporting.'] : []),
    'Source text is for private editorial reference; it has not been rewritten or fact-checked.'
  ]
  return { original: input, cleaned: processed.cleaned, words: processed.words, paragraphs: processed.paragraphCount,
    links: processed.links, relatedLinesRemoved: removed, metadataRemoved, notices }
}
// SOURCE REFERENCE EXTRACTION — END


const FULL_TEXT_RESEARCH_MARKER = 'ARTICLE_RESEARCH_APPROVED'
const FULL_TEXT_REUSE_MARKER = 'FULL_TEXT_REUSE_APPROVED'
const IMAGE_REUSE_MARKER = 'IMAGE_REUSE_APPROVED'
const MULTI_LABEL_PUBLISHER_SUFFIXES = new Set(['co.uk','org.uk','ac.uk','gov.uk','com.au','net.au','org.au','co.nz','org.nz','co.ke','or.ke','go.ke','ac.ke','com.ug','co.ug','go.ug','co.tz','or.tz','co.za','org.za','com.ng','com.gh','com.in','co.in'])

function publisherDomain(host) {
  const labels = String(host || '').toLowerCase().replace(/^www\./, '').split('.').filter(Boolean)
  if (labels.length <= 2) return labels.join('.')
  return MULTI_LABEL_PUBLISHER_SUFFIXES.has(labels.slice(-2).join('.')) ? labels.slice(-3).join('.') : labels.slice(-2).join('.')
}

function hasFullTextResearchMarker(notes) {
  return String(notes || '').toUpperCase().split(/[^A-Z0-9_]+/).includes(FULL_TEXT_RESEARCH_MARKER)
}

function hasRightsMarker(notes, marker) {
  return String(notes || '').toUpperCase().split(/[^A-Z0-9_]+/).includes(marker)
}

function rightsEvidenceFromNotes(notes) {
  const match = String(notes || '').match(/^Rights evidence URL:\s*(https:\/\/\S+)\s*$/im)
  return match ? match[1].trim() : ''
}

function editableRightsNotes(notes) {
  return String(notes || '').replace(new RegExp(`\\b${FULL_TEXT_RESEARCH_MARKER}\\b`, 'gi'), '')
    .split(/\r?\n/)
    .filter(line => !/^Rights evidence URL:/i.test(line.trim()))
    .join('\n').replace(/[ \t]{2,}/g, ' ').trim()
}

function sourceEditDefaults(source) {
  return {
    source_homepage: String(source?.source_homepage || ''),
    rights_notes: editableRightsNotes(source?.notes),
    full_text_authorized: source?.full_text_research_allowed === true,
    full_text_reuse_authorized: source?.commercial_republication_allowed === true,
    image_reuse_authorized: source?.image_reuse_allowed === true,
    rights_evidence_url: String(source?.rights_reference || ''),
    research_priority: source?.research_priority ?? 100
  }
}

function composeSourceNotes(edit) {
  const lines = String(edit?.rights_notes || '').split(/\r?\n/).map(line => line.trimEnd()).filter(Boolean)
  const evidenceUrl = String(edit?.rights_evidence_url || '').trim()
  if (edit?.full_text_authorized || edit?.full_text_reuse_authorized || edit?.image_reuse_authorized) {
    lines.push(`Rights evidence URL: ${evidenceUrl}`)
  }
  if (edit?.full_text_authorized) lines.push(FULL_TEXT_RESEARCH_MARKER)
  if (edit?.full_text_reuse_authorized) lines.push(FULL_TEXT_REUSE_MARKER)
  if (edit?.image_reuse_authorized) lines.push(IMAGE_REUSE_MARKER)
  return lines.join('\n').slice(0, 12000)
}

function validHttpsUrl(value, label) {
  const raw = String(value || '').trim()
  if (!raw) return null
  let url
  try { url = new URL(raw) } catch { throw new Error(`${label} must be a valid HTTPS URL.`) }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !url.hostname.includes('.')) {
    throw new Error(`${label} must be a public HTTPS URL without credentials or a custom port.`)
  }
  url.hash = ''
  return url.toString()
}


export default function NewsAutomationManager({ onOpenWebsiteDraft, onRefreshArticles }) {
  const [sources, setSources] = useState([])
  const [settings, setSettings] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [fetching, setFetching] = useState(false)
  const [fetchReport, setFetchReport] = useState(null)
  const [queue, setQueue] = useState([])
  const [runLog, setRunLog] = useState([])
  const [runLogError, setRunLogError] = useState('')
  const [operationsUpdatedAt, setOperationsUpdatedAt] = useState(null)
  const [operationsRefreshMode, setOperationsRefreshMode] = useState('connecting')
  const intelligence = useMemo(() => analyzeStories(queue), [queue])
  const intelligenceSummary = useMemo(() => {
    const pairMap = new Map()
    const groupMap = new Map()
    let storiesInGroups = 0
    for (const [id, meta] of intelligence) {
      if (meta.group) groupMap.set(meta.group.id, meta.group)
      if (meta.group) storiesInGroups += 1
      for (const match of meta.related || []) {
        const key = [String(id), String(match.id)].sort().join('::')
        if (!pairMap.has(key)) pairMap.set(key, match)
      }
    }
    const pairs = [...pairMap.values()]
    return {
      possibleDuplicatePairs: pairs.filter(match => match.kind !== 'Related coverage').length,
      relatedGroups: groupMap.size,
      storiesInGroups,
      relatedPairs: pairs.filter(match => match.kind === 'Related coverage').length
    }
  }, [intelligence])
  const [integrityReports, setIntegrityReports] = useState({})
  const integritySummary = useMemo(() => {
    const reports = Object.values(integrityReports)
    return {
      screened: reports.length,
      needsReview: reports.filter(report => report.reviewRequired).length,
      insufficient: reports.filter(report => report.relevanceBand === 'Insufficient material').length
    }
  }, [integrityReports])
  const [intelligenceCategory, setIntelligenceCategory] = useState('all')
  const [intelligenceSort, setIntelligenceSort] = useState('latest')
  const [relatedOnly, setRelatedOnly] = useState(false)
  const [priorityBatch, setPriorityBatch] = useState(false)
  const [queueLoading, setQueueLoading] = useState(false)
  const [queueError, setQueueError] = useState('')
  const [preparingId, setPreparingId] = useState(null)
  const [preparingType, setPreparingType] = useState(null)
  const [draftFeedback, setDraftFeedback] = useState(null)
  const [manualEditorId, setManualEditorId] = useState(null)
  const [manualDrafts, setManualDrafts] = useState({})
  const [sourcePaste, setSourcePaste] = useState({})
  const [sourceReports, setSourceReports] = useState({})
  const [sourceArticleRefs, setSourceArticleRefs] = useState({})
  const sourceResearchLock = useRef(false)
  const [researchGate, setResearchGate] = useState({})
  const [articleResearchBusyId, setArticleResearchBusyId] = useState(null)
  const [articleResearchFeedback, setArticleResearchFeedback] = useState({})
  const [batchResearch, setBatchResearch] = useState({ running: false, completed: 0, total: 0, ready: 0, held: 0, detail: '' })
  const batchLock = useRef(false)
  const batchStop = useRef(false)
  const batchMounted = useRef(true)
  const [autoBatch, setAutoBatch] = useState(() => loadEditorialBatchProgress())
  const [batchPolish, setBatchPolish] = useState(false)
  useEffect(() => { batchMounted.current = true; return () => { batchMounted.current = false; batchStop.current = true } }, [])
  useEffect(() => { persistEditorialBatchProgress(autoBatch) }, [autoBatch])
  const [editorTools, setEditorTools] = useState(getEditorTools)
  const [articleExtras, setArticleExtras] = useState({})
  const [toolNotice, setToolNotice] = useState('')
  const [websiteBotReports, setWebsiteBotReports] = useState({})
  const [websiteBotUndo, setWebsiteBotUndo] = useState({})
  const [manualSavingId, setManualSavingId] = useState(null)
  // Readiness for finished editorial work, NOT the preliminary RSS briefing.
  const [readinessBusyId, setReadinessBusyId] = useState(null)
  const [readinessReports, setReadinessReports] = useState({})
  const [expandedDraftId, setExpandedDraftId] = useState(null)
  // Private editorial review workflow. These controls never publish articles.
  const [queueStatusFilter, updateQueueStatusFilter] = useState('pending')
  const [queueSearch, updateQueueSearch] = useState('')
  const [queueLocation, updateQueueLocation] = useState('')
  const [queuePage, setQueuePage] = useState(0)
  const [queueTotal, setQueueTotal] = useState(null)
  const [queueMedia, setQueueMedia] = useState({})
  const [openPhotoToolsId, setOpenPhotoToolsId] = useState(null)
  const queueRequest = useRef(0)
  const queueQueryRef = useRef(null)
  const queueWorkRef = useRef(false)
  queueQueryRef.current = { stage: queueStatusFilter, search: queueSearch, location: queueLocation, page: queuePage }
  function setQueueStatusFilter(value) { updateQueueStatusFilter(value); setQueuePage(0); setOpenPhotoToolsId(null) }
  function setQueueSearch(value) { updateQueueSearch(value); setQueuePage(0) }
  function setQueueLocation(value) { updateQueueLocation(value); setQueuePage(0) }
  const [publishingItems, setPublishingItems] = useState([])
  const [publishingLoading, setPublishingLoading] = useState(false)
  const [publishingError, setPublishingError] = useState('')
  const [publishingCheckedAt, setPublishingCheckedAt] = useState(null)
  const [openReviewId, setOpenReviewId] = useState(null)
  const [reviewForms, setReviewForms] = useState({})
  const [reviewBusyId, setReviewBusyId] = useState(null)
  const [reviewFeedback, setReviewFeedback] = useState(null)
  const [convertingId, setConvertingId] = useState(null)
  const [conversionFeedback, setConversionFeedback] = useState(null)
  const [draftCategories, setDraftCategories] = useState({})
  // Prime News Bot v1: research and editing assistant, never an autonomous publisher.
  const [botBusyId, setBotBusyId] = useState(null)
  const [botResults, setBotResults] = useState({})
  const [botMode, setBotMode] = useState('manual')
  const [workspaceTab, setWorkspaceTab] = useState('inbox')
  const [localAiModels, setLocalAiModels] = useState([])
  const [localAiChecking, setLocalAiChecking] = useState(false)
  const [localAiMessage, setLocalAiMessage] = useState('Not checked yet')
  const [botFocusedOnly, setBotFocusedOnly] = useState(false)
  const [draft, setDraft] = useState({ name: '', feed_url: '', source_homepage: '', source_type: 'rss', notes: '' })
  const [sourceEdits, setSourceEdits] = useState({})

  async function checkWorkbenchLocalAi() {
    if (localAiChecking) return
    setLocalAiChecking(true)
    setLocalAiMessage('Checking Ollama at 127.0.0.1:11434…')
    try {
      const names = await detectLocalModels()
      setLocalAiModels(names)
      setLocalAiMessage(names.length
        ? `Connected. ${names.length} local model(s) available. Open a pending story editor below to generate an editorial draft.`
        : 'Ollama responded, but no models are installed. Run ollama list in PowerShell.')
    } catch (error) {
      setLocalAiModels([])
      setLocalAiMessage(`${error?.message || 'Could not reach Ollama.'} If PowerShell can reach it but Chrome cannot, check the browser console for a CORS or private-network request error.`)
    } finally {
      setLocalAiChecking(false)
    }
  }

  const queueEditing = Boolean(manualEditorId || openReviewId || openPhotoToolsId || manualSavingId || preparingId || reviewBusyId || convertingId || autoBatch.running || batchResearch.running || botBusyId || articleResearchBusyId)
  queueWorkRef.current = queueEditing

  const loadQueue = useCallback(async ({ preserveReports = false, background = false } = {}) => {
    const request = ++queueRequest.current
    const { stage, search, location, page } = queueQueryRef.current
    if (!background) setQueueLoading(true)
    setQueueError('')
    try {
      const base = supabase.from('newsroom_ingestion_queue')
        .select(QUEUE_FIELDS, { count: 'exact' })
      const { data, error, count } = await applyQueueSearch(applyQueueStage(base, stage), search, location)
        .order('fetched_at', { ascending: false }).order('id')
        .range(page * QUEUE_PAGE_SIZE, (page + 1) * QUEUE_PAGE_SIZE - 1)
      if (error) throw error
      if (request !== queueRequest.current || (background && queueWorkRef.current)) return
      if (JSON.stringify({stage,search,location,page}) !== JSON.stringify(queueQueryRef.current)) return
      if (count != null && page > 0 && page * QUEUE_PAGE_SIZE >= count) {
        setQueuePage(Math.max(0, Math.ceil(count / QUEUE_PAGE_SIZE) - 1))
        return
      }
      const rows = data || []
      setQueue(rows)
      setQueueTotal(count)
      const ids = [...new Set(rows.map(item => item.selected_media_id).filter(Boolean))]
      if (!ids.length) setQueueMedia({})
      else {
        const result = await supabase.from(TABLE)
          .select('id,object_path,source_page,credit,licence,licence_url,alt_text,caption,rights_status')
          .in('id', ids)
        if (request !== queueRequest.current) return
        if (!result.error) setQueueMedia(Object.fromEntries((result.data || []).map(row => [row.id, row])))
        else setQueueMedia({})
      }
      if (!preserveReports) { setIntegrityReports({}); setReadinessReports({}) }
    } catch (error) {
      if (request === queueRequest.current) setQueueError(`Unable to read ingestion queue: ${error.message}`)
    } finally {
      if (request === queueRequest.current) setQueueLoading(false)
    }
  }, [])

  const previouslyEditing = useRef(false)
  useEffect(() => {
    if (previouslyEditing.current && !queueEditing && !queueLoading) loadQueue({ preserveReports: true, background: true })
    previouslyEditing.current = queueEditing
  }, [queueEditing, queueLoading, loadQueue])

  // Query the database, not a small locally filtered snapshot. Debounce typing
  // and invalidate old requests before changing filters or pages.
  useEffect(() => {
    ++queueRequest.current
    setQueueLoading(true)
    setQueue([])
    setQueueTotal(null)
    setQueueMedia({})
    const timer = window.setTimeout(() => loadQueue({ preserveReports: true }), 250)
    return () => { window.clearTimeout(timer); ++queueRequest.current }
  }, [queueStatusFilter, queueSearch, queueLocation, queuePage, loadQueue])

  const reload = useCallback(async () => {
    setLoading(true)
    setMessage('')
    try {
      const [sourcesResult, initialSettingsResult] = await Promise.all([
        supabase.from('newsroom_news_sources').select('id,name,feed_url,source_homepage,source_type,usage_permission,attribution_required,enabled,public_wire_enabled,notes,created_at,full_text_research_allowed,commercial_republication_allowed,image_reuse_allowed,rights_reference,rights_status,research_priority').order('created_at', { ascending: false }),
        supabase.from('newsroom_automation_settings').select('id,automation_enabled,approval_mode,publishing_mode,automated_publisher_name,fetch_interval_minutes,last_scheduled_fetch_at,editorial_auto_enabled,editorial_interval_minutes,last_editorial_run_at,last_editorial_run_status').eq('id', 1).single()
      ])

      if (sourcesResult.error) throw sourcesResult.error

      // Keep the settings workspace usable while the optional scheduler migration
      // is being deployed. The scheduled-run timestamp appears after migration.
      let settingsResult = initialSettingsResult
      if (
        settingsResult.error &&
        /automated_publisher_name|last_scheduled_fetch_at|editorial_auto_enabled|editorial_interval_minutes|last_editorial_run_at|last_editorial_run_status|column .* does not exist/i.test(settingsResult.error.message || '')
      ) {
        settingsResult = await supabase
          .from('newsroom_automation_settings')
          .select('id,automation_enabled,approval_mode,publishing_mode,fetch_interval_minutes,last_scheduled_fetch_at')
          .eq('id', 1)
          .single()
      }

      if (settingsResult.error) throw settingsResult.error

      const loadedSources = sourcesResult.data || []
      setSources(loadedSources)
      setSourceEdits(Object.fromEntries(loadedSources.map(source => [source.id, sourceEditDefaults(source)])))
      setSettings({
        ...settingsResult.data,
        publishing_mode: settingsResult.data?.publishing_mode || 'manual',
        automated_publisher_name: settingsResult.data?.automated_publisher_name || 'Prime Media Editorial Desk',
        automated_publisher_available: Object.hasOwn(settingsResult.data || {}, 'automated_publisher_name'),
        editorial_auto_enabled: Boolean(settingsResult.data?.editorial_auto_enabled),
        editorial_interval_minutes: settingsResult.data?.editorial_interval_minutes || 60,
        last_scheduled_fetch_at: settingsResult.data?.last_scheduled_fetch_at || null,
        last_editorial_run_at: settingsResult.data?.last_editorial_run_at || null,
        last_editorial_run_status: settingsResult.data?.last_editorial_run_status || null
      })
    } catch (error) {
      setMessage(`Unable to load automation configuration: ${error.message}. Check that Part 46 SQL ran successfully and your account is Admin.`)
    } finally {
      setLoading(false)
    }
  }, [])

  // Read-only publication monitor: reuses the same server RPC as Editorial Review.
  // The database cron job is already configured separately; this view does not
  // schedule, approve, modify or publish articles.
  const loadPublishingMonitor = useCallback(async () => {
    setPublishingLoading(true)
    setPublishingError('')
    try {
      const { data, error } = await supabase.rpc('newsroom_editorial_queue')
      if (error) throw error
      if (!Array.isArray(data)) throw new Error('Unexpected editorial queue response.')
      setPublishingItems(data)
      setPublishingCheckedAt(new Date().toISOString())
    } catch (error) {
      setPublishingError(error?.message || 'Could not retrieve publication status.')
      setPublishingItems([])
      setPublishingCheckedAt(null)
    } finally {
      setPublishingLoading(false)
    }
  }, [])


  // Read-only execution log for the scheduled AI worker. Needs migration
  // 20261127000600 (admin read policy); fails softly until it is applied.
  const loadRunLog = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('newsroom_automation_run_log')
        .select('id,run_type,publishing_mode,status,attempted,drafted,held,error_count,details,created_at')
        .order('created_at', { ascending: false })
        .limit(10)
      if (error) throw error
      setRunLog(data || [])
      setRunLogError('')
    } catch (error) {
      setRunLog([])
      setRunLogError(error?.message || 'Could not read the execution log.')
    }
  }, [])

  useEffect(() => { reload() }, [reload])

  // Keep the operations centre current without requiring manual refreshes.
  // Realtime is an enhancement; polling remains the fallback when a table is
  // not enabled in the Supabase Realtime publication.
  useEffect(() => {
    let active = true
    let refreshing = false
    let realtimeConnected = false
    const refreshOperations = async () => {
      if (!active || refreshing || document.visibilityState === 'hidden') return
      refreshing = true
      try {
        await Promise.allSettled([
          ...(!queueWorkRef.current ? [loadQueue({ preserveReports: true, background: true })] : []),
          loadRunLog(), loadPublishingMonitor()
        ])
        if (active) {
          setOperationsUpdatedAt(new Date().toISOString())
          setOperationsRefreshMode(realtimeConnected ? 'realtime' : 'polling')
        }
      } finally {
        refreshing = false
      }
    }

    const timer = window.setInterval(refreshOperations, 30_000)
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refreshOperations()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)

    const channel = supabase
      .channel('prime-newsroom-operations-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'newsroom_ingestion_queue' }, refreshOperations)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'newsroom_automation_run_log' }, refreshOperations)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'article_editorial_workflow' }, refreshOperations)
      .subscribe(status => {
        if (!active) return
        if (status === 'SUBSCRIBED') {
          realtimeConnected = true
          setOperationsRefreshMode('realtime')
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          realtimeConnected = false
          setOperationsRefreshMode('polling')
        }
      })
    Promise.allSettled([loadRunLog(), loadPublishingMonitor()]).then(() => { if (active) setOperationsUpdatedAt(new Date().toISOString()) })

    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      supabase.removeChannel(channel)
    }
  }, [loadQueue, loadRunLog, loadPublishingMonitor])
  // Editor conveniences are stored locally in this browser only. They do not
  // change server-side automation or grant automatic publication rights.
  useEffect(() => {
    try { window.localStorage.setItem(TOOL_SETTINGS_KEY, JSON.stringify(editorTools)) }
    catch { /* Private browsing or storage disabled. Tools remain usable. */ }
  }, [editorTools])

  function updateEditorTool(name, enabled) {
    setEditorTools(current => ({ ...current, [name]: enabled }))
  }

  function updateArticleExtra(id, patch) {
    setArticleExtras(current => ({
      ...current,
      [id]: { ...(current[id] || {}), ...patch }
    }))
  }

  // Website-first local processor: analyze, preview, apply and undo independently of any AI API.
  function analyzeWebsiteDraft(item) {
    const original = String(manualDrafts[item.id] || '')
    const report = prepareWebsiteBotDraft(original, item.original_url)
    setWebsiteBotReports(current => ({ ...current, [item.id]: report }))
    setToolNotice('Local article analysis complete. Preview below; no Supabase changes have been made.')
  }

  function applyWebsiteDraftCleanup(item) {
    const report = websiteBotReports[item.id]
    if (!report) return
    const currentText = String(manualDrafts[item.id] || '')
    if (item.review_status !== 'pending') {
      setToolNotice('Only pending drafts are editable. Refresh the queue.')
      return
    }
    if (report.original !== currentText) {
      setWebsiteBotReports(current => ({ ...current, [item.id]: prepareWebsiteBotDraft(currentText, item.original_url) }))
      setToolNotice('The article changed since analysis. A fresh preview is ready; review and apply again.')
      return
    }
    if (!report.changed) {
      setToolNotice('No cleanup changes are necessary. Your draft has not been modified.')
      return
    }
    setWebsiteBotUndo(current => ({ ...current, [item.id]: currentText }))
    setManualDrafts(current => ({ ...current, [item.id]: report.cleaned }))
    setWebsiteBotReports(current => ({ ...current, [item.id]: prepareWebsiteBotDraft(report.cleaned, item.original_url) }))
    setToolNotice('Cleanup applied in this browser only. Use the existing Save editorial draft button to save to Supabase.')
  }

  function undoWebsiteDraftCleanup(item) {
    if (!Object.prototype.hasOwnProperty.call(websiteBotUndo, item.id)) return
    const original = websiteBotUndo[item.id]
    setManualDrafts(current => ({ ...current, [item.id]: original }))
    setWebsiteBotReports(current => ({ ...current, [item.id]: prepareWebsiteBotDraft(original, item.original_url) }))
    setWebsiteBotUndo(current => { const next = { ...current }; delete next[item.id]; return next })
    setToolNotice('Cleanup undone in this browser. Nothing changed in Supabase.')
  }

  async function copyForExternalEditor(item) {
    const text = [
      'Source material for editorial research — verify facts and permissions:',
      `Headline: ${item.title || ''}`,
      `Excerpt: ${item.source_excerpt || ''}`,
      `Source: ${item.original_url || ''}`,
      'Create original, fact-checked reporting; do not copy protected content verbatim.'
    ].join('\n\n')
    try {
      await navigator.clipboard.writeText(text)
      setToolNotice('Source summary copied. Open your subscribed writing tool in another tab, edit there, then paste the result into Manual Draft. No automatic third-party integration is used.')
    } catch {
      setToolNotice('Browser clipboard permission was denied. Select the source headline and excerpt above and copy them manually.')
    }
  }


  async function fetchNow() {
    if (fetching || saving || reviewBusyId || convertingId || !settings?.automation_enabled) return
    const enabledCount = sources.filter(source => source.enabled && source.usage_permission === 'approved' && source.source_type === 'rss').length
    if (enabledCount === 0) {
      setMessage('Approve and enable at least one RSS source before fetching.')
      return
    }
    setFetching(true)
    setFetchReport(null)
    setMessage('Requesting permitted RSS headlines from the secure news-automation function…')
    try {
      const { data: authData, error: authError } = await supabase.auth.getSession()
      if (authError) throw authError
      if (!authData.session?.access_token) throw new Error('Your session has expired. Sign in again as an administrator.')
      const { data, error } = await supabase.functions.invoke('news-automation', {
        method: 'POST',
        body: {}
      })
      if (error) {
        let details = error.message
        if (error.context && typeof error.context.json === 'function') {
          try {
            const payload = await error.context.json()
            details = payload?.error || payload?.message || details
          } catch { /* response may not contain JSON */ }
        }
        throw new Error(details)
      }
      if (!data || typeof data !== 'object') throw new Error('The function returned an unexpected response.')
      setFetchReport(data)
      setMessage(data.message || 'Fetch request completed. Newly collected items remain pending.')
      await loadQueue()
    } catch (error) {
      setMessage(`Fetch failed: ${error.message}. Verify that the Edge Function is deployed, JWT verification and Admin access are configured, and the allowed browser origin matches your site.`)
    } finally {
      setFetching(false)
    }
  }

  // Generate either an existing short briefing or a longer unverified article draft.
  // Both save only to a pending private queue record. Nothing is approved or published.
  async function prepareEditorialDraft(item, type = 'briefing') {
    if (preparingId || fetching || saving || reviewBusyId || convertingId) return
    if (item.review_status !== 'pending' || item.rewritten_draft != null) return
    if (!['briefing', 'article'].includes(type)) return
    if (type === 'article' && (item.full_text_permission !== 'approved' || String(item.source_full_text || '').trim().length < 600)) {
      setDraftFeedback({ id: item.id, type: 'error', text: 'Full article preparation requires at least 600 characters of source text marked approved for use. You can prepare a short briefing or write an original article manually instead.' })
      return
    }

    setPreparingId(item.id)
    setPreparingType(type)
    setDraftFeedback({ id: item.id, type: 'info', text: type === 'article' ? 'Preparing a longer unverified article draft…' : 'Preparing an unverified editorial briefing…' })

    try {
      const { data: authData, error: authError } = await supabase.auth.getSession()
      if (authError) throw authError
      if (!authData.session?.access_token) {
        throw new Error('Your session has expired. Sign in again as an administrator.')
      }

      const { data, error } = await supabase.functions.invoke('news-editorial-draft', {
        method: 'POST',
        body: { action: type === 'article' ? 'generate_article_draft' : 'generate_brief', item_id: item.id }
      })

      if (error) {
        let detail = error.message || 'Editorial draft request failed.'
        if (error.context && typeof error.context.json === 'function') {
          try {
            const body = await error.context.json()
            detail = body?.error || body?.message || detail
          } catch {
            // A network failure may have no JSON response.
          }
        }
        throw new Error(detail)
      }
      if (!data || data.ok !== true || data.draft_saved !== true || data.draft_type !== type) {
        throw new Error(data?.error || 'The server did not confirm saving the requested draft type. Verify that the Phase 15I Edge Function is deployed.')
      }

      if (queueStatusFilter === 'needs_draft') setQueueStatusFilter('needs_review')
      else await loadQueue()
      setExpandedDraftId(item.id)
      setDraftFeedback({
        id: item.id,
        type: 'success',
        text: type === 'article'
          ? 'Unverified article draft saved privately. Use Edit saved briefing to revise it, then verify claims, add licensed images and complete the editorial checklist. Nothing was published.'
          : 'Unverified briefing saved privately. Review the draft and fact-checking notes below.'
      })
    } catch (error) {
      setDraftFeedback({
        id: item.id,
        type: 'error',
        text: `Could not prepare editorial draft: ${error?.message || 'Unknown error'}`
      })
    } finally {
      setPreparingId(null)
      setPreparingType(null)
    }
  }

  // Bot first assembles a safe offline editorial workpack. If research is requested,
  // it also tries the EXISTING authenticated Edge Function; failures never block
  // manual drafting. Bot work is not proof of verification or publication rights.
  async function runPrimeBot(item, requestResearch = false) {
    if (botBusyId || manualSavingId || preparingId || fetching || reviewBusyId || convertingId) return
    if (item.review_status !== 'pending') return
    const existing = String(manualDrafts[item.id] || '').trim()
    if (existing && !window.confirm('An unsaved draft is open. Keep your text and prepare the bot research pack separately?')) return
    setBotBusyId(item.id)
    setManualEditorId(item.id)
    setExpandedDraftId(item.id)
    setBotResults(prev => ({ ...prev, [item.id]: { status: 'preparing', message: 'Preparing private editorial workpack…' } }))
    try {
      const pack = buildResearchPack(item)
      // Research notes must never be mistaken for a finished article.
      // Keep the editable draft blank, or retain an already saved draft unchanged.
      if (!existing && item.rewritten_draft) {
        setManualDrafts(prev => ({ ...prev, [item.id]: item.rewritten_draft }))
      }
      const sourceReport = extractSourceArticle(
        sourcePaste[item.id]?.trim() || item.source_full_text || item.source_excerpt || '',
        item.title, item.original_url
      )
      setSourceReports(prev => ({ ...prev, [item.id]: sourceReport }))
      if (!requestResearch) {
        setBotResults(prev => ({ ...prev, [item.id]: {
          status: 'manual',
          message: sourceReport.words >= 80
            ? 'Source reference extracted and separated from the blank editorial draft. Review the source below, then write your original story. No fabricated AI article or template was inserted.'
            : 'Only an excerpt or incomplete source is available. Paste permitted full source text for review; the draft stays blank until an editor writes it.',
          pack
        } }))
        return
      }
      const { data: auth, error: authError } = await supabase.auth.getSession()
      if (authError || !auth.session?.access_token) throw new Error('Administrator session expired. Sign in again.')
      const { data, error } = await supabase.functions.invoke('news-article-research', {
        method: 'POST',
        body: { item_id: item.id }
      })
      if (error) {
        let detail = error.message || 'Research provider unavailable.'
        try {
          const payload = await error.context?.clone?.().json()
          detail = payload?.error || payload?.message || detail
        } catch { /* Return actionable fallback without changing the queue. */ }
        throw new Error(detail)
      }
      if (!data || data.ok !== true) throw new Error(data?.error || 'Research provider returned an unexpected result.')
      const researchText = String(data.research_pack || data.cleaned || '').trim()
      const independentCount = Number(data.independent_source_count ?? (Array.isArray(data.sources) ? data.sources.length : 0))
      const domainCount = Number(data.distinct_publisher_domains ?? independentCount)
      const primaryAuthorized = data.research_summary?.primary_authorized === true || data.mode === 'authorized_original_article'
      const researchReady = data.research_ready === true
      setResearchGate(prev => ({ ...prev, [item.id]: { ready: researchReady, text: researchText } }))
      if (researchText) setSourcePaste(prev => ({ ...prev, [item.id]: researchText }))
      if (researchReady) {
        const report = extractSourceArticle(researchText, item.title, item.original_url)
        if (!report.cleaned) throw new Error('Research pack was returned but could not be prepared for the editor.')
        setSourceReports(prev => ({ ...prev, [item.id]: report }))
      } else {
        setSourceReports(prev => { const next = { ...prev }; delete next[item.id]; return next })
      }
      // Display research as evidence for an editor; weak or single-source matches do not unlock Qwen.
      setBotResults(prev => ({ ...prev, [item.id]: {
        status: researchReady ? 'researched' : 'fallback',
        message: researchReady
          ? `Research pack ready (${primaryAuthorized ? 'authorized original-source reference' : `${domainCount} distinct publisher domain(s)`}; ${data.evidence_word_count ?? 0} evidence words). Verify every claim and inspect source links before using Qwen.`
          : `Research returned ${domainCount} distinct publisher domain(s) across ${independentCount} source(s), which is not enough to unlock Qwen. Fallback needs two publisher domains and 300 evidence words. The research notes remain available for manual checking.`,
        research: data,
        pack
      } }))
    } catch (error) {
      setBotResults(prev => ({ ...prev, [item.id]: {
        status: 'fallback',
        message: `AI research unavailable: ${error.message}. The manual workpack is still ready; the rest of the newsroom remains usable.`,
        pack: buildResearchPack(item)
      } }))
    } finally {
      setBotBusyId(null)
    }
  }

  // Phase 18E: retrieve research-only source text through a separately authorized
  // Edge Function. No publisher content or rights status is persisted by this action.
  async function fetchPermittedSourceResearch(item, openEditor = true) {
    if (sourceResearchLock.current || articleResearchBusyId || item.review_status !== 'pending') return
    sourceResearchLock.current = true
    setArticleResearchBusyId(item.id)
    setArticleResearchFeedback(prev => ({ ...prev, [item.id]: 'Checking source authorization and fetching permitted article reference…' }))
    try {
      const { data, error } = await supabase.functions.invoke('news-article-research', {
        method: 'POST', body: { item_id: item.id, free_only: true }
      })
      if (error) {
        let detail = error.message || 'Research extraction failed.'
        try { const json = await error.context?.clone?.().json(); detail = json?.error || detail } catch { /* no readable response */ }
        throw new Error(detail)
      }
      const researchText = String(data?.research_pack || data?.cleaned || '').trim()
      if (!data?.ok || !researchText) throw new Error(data?.error || 'No permitted article or independent research evidence returned.')
      setSourceArticleRefs(prev => ({
        ...prev,
        [item.id]: String(data.primary_source?.text || '')
      }))
      const independentCount = Number(data.independent_source_count ?? (Array.isArray(data.sources) ? data.sources.length : 0))
      const domainCount = Number(data.distinct_publisher_domains ?? independentCount)
      const primaryAuthorized = data.research_summary?.primary_authorized === true || data.mode === 'authorized_original_article'
      const researchReady = data.research_ready === true
      setResearchGate(prev => ({ ...prev, [item.id]: { ready: researchReady, text: researchText } }))
      setSourcePaste(prev => !openEditor && String(prev[item.id] || "").trim() ? prev : ({ ...prev, [item.id]: researchText }))
      if (researchReady) {
        const report = extractSourceArticle(researchText, item.title, item.original_url)
        if (!report.cleaned) throw new Error('Research pack could not be prepared for the editor.')
        setSourceReports(prev => ({ ...prev, [item.id]: report }))
        setArticleResearchFeedback(prev => ({ ...prev, [item.id]: `Research pack ready: ${data.evidence_word_count ?? 0} evidence words; ${primaryAuthorized ? 'one authorized original-source reference' : `${domainCount} distinct publisher domain(s) across ${independentCount} source(s)`}. Verify every claim and source link before using Qwen. No article saved.` }))
      } else {
        setSourceReports(prev => { const next = { ...prev }; delete next[item.id]; return next })
        setArticleResearchFeedback(prev => ({ ...prev, [item.id]: `Research held: ${domainCount} distinct publisher domain(s) across ${independentCount} source(s). Research-based editorial processing requires two eligible independent publishers and 300 source-evidence words. Search summaries are discovery leads only. Research notes remain visible for manual review. ${data.evidence_word_count ?? 0} evidence words. ${(data.limitations || []).join(" ")}` }))
      }
      if (openEditor) setManualEditorId(item.id)
      if (openEditor) setExpandedDraftId(item.id)
    } catch (err) {
      setArticleResearchFeedback(prev => ({ ...prev, [item.id]: `Research unavailable: ${err.message}. Existing RSS and manual editor remain available.` }))
    } finally { sourceResearchLock.current = false; setArticleResearchBusyId(null) }
  }

  // News Centre: bounded batch research. The Edge Function independently checks
  // administrator role, original source, authorization and URL safety for EACH item.
  // We never auto-save source text, alter licence flags or publish an article.
  async function researchNextFive() {
    if (batchResearch.running || articleResearchBusyId || fetching) return
    const eligible = queue.filter(item =>
      item.review_status === 'pending' &&
      !String(item.rewritten_draft || '').trim() &&
      !sourceReports[item.id]?.cleaned &&
      item.original_url
    ).slice(0, 5)
    if (!eligible.length) {
      setBatchResearch({ running: false, completed: 0, total: 0, ready: 0, held: 0,
        detail: 'No unresearched pending stories on this page. Choose Research pending, or fetch news.' })
      return
    }
    setBatchResearch({ running: true, completed: 0, total: eligible.length, ready: 0, held: 0, detail: 'Starting authorized source research…' })
    let ready = 0
    let held = 0
    for (const [index, item] of eligible.entries()) {
      setBatchResearch(previous => ({ ...previous, detail: `Researching ${index + 1}/${eligible.length}: ${item.title || 'Untitled story'}` }))
      try {
        const { data, error } = await supabase.functions.invoke('news-article-research', {
          method: 'POST', body: { item_id: item.id }
        })
        if (error) {
          let reason = error.message || 'Research service unavailable'
          try { const body = await error.context?.clone?.().json(); reason = body?.error || reason } catch { /* use transport error */ }
          throw new Error(reason)
        }
        const researchText = String(data?.research_pack || data?.cleaned || '').trim()
        if (!data?.ok || !researchText) throw new Error(data?.error || 'No permitted article or independent research evidence returned')
        const independentCount = Number(data.independent_source_count ?? (Array.isArray(data.sources) ? data.sources.length : 0))
        const domainCount = Number(data.distinct_publisher_domains ?? independentCount)
        const primaryAuthorized = data.research_summary?.primary_authorized === true || data.mode === 'authorized_original_article'
        const researchReady = data.research_ready === true
      setResearchGate(prev => ({ ...prev, [item.id]: { ready: researchReady, text: researchText } }))
        setSourcePaste(previous => ({ ...previous, [item.id]: researchText }))
        if (!researchReady) {
          setSourceReports(previous => { const next = { ...previous }; delete next[item.id]; return next })
          throw new Error(`Only ${domainCount} distinct publisher domain(s) across ${independentCount} source(s). Need two eligible independent publishers and 300 evidence words.`)
        }
        const report = extractSourceArticle(researchText, item.title, item.original_url)
        if (!report.cleaned || report.words < 95) throw new Error('Research pack does not meet the source-readiness requirement')
        setSourceReports(previous => ({ ...previous, [item.id]: report }))
        setArticleResearchFeedback(previous => ({ ...previous, [item.id]: `Research ready (${data.evidence_word_count ?? 0} evidence words; ${primaryAuthorized ? 'authorized original source' : `${domainCount} publisher domains`}). Open this story in Qwen to prepare an original draft.` }))
        ready++
      } catch (err) {
        held++
        setArticleResearchFeedback(previous => ({ ...previous, [item.id]: `Held for review: ${err.message}` }))
      }
      setBatchResearch(previous => ({ ...previous, completed: index + 1, ready, held }))
    }
    setBatchResearch({ running: false, completed: eligible.length, total: eligible.length, ready, held,
      detail: `Research finished: ${ready} ready for Qwen; ${held} held. Select a story below to edit. Nothing was published.` })
  }

  // Phase 17C. Reuses server research readiness and existing local engine.
  // Phase 18D: resumable batch processing. Progress metadata is stored in this
  // browser only; the live Supabase queue remains the authority for draft eligibility.
  async function startEditorialBatch(resume = false) {
    if (batchLock.current || queueEditing || fetching || saving || queueLoading) return

    const resumableIds = new Set(
      autoBatch.rows
        .filter(row => ['Queued', 'Interrupted', 'Failed'].includes(row.status))
        .map(row => String(row.id))
    )
    // A resumed batch may contain IDs from another queue page.
    let sourceQueue = queue
    if (resume && resumableIds.size) {
      batchLock.current = true
      try {
        const result = await supabase.from('newsroom_ingestion_queue').select(QUEUE_FIELDS)
          .in('id', [...resumableIds].slice(0, 100))
          .eq('review_status', 'pending').is('rewritten_draft', null)
        if (result.error) throw result.error
        sourceQueue = result.data || []
      } catch (error) {
        setAutoBatch(previous => ({ ...previous, message: 'Could not check unfinished stories: ' + error.message }))
        return
      } finally {
        batchLock.current = false
      }
    }
    const eligibleQueue = sourceQueue.filter(item =>
      item.review_status === 'pending' &&
      item.rewritten_draft === null &&
      !item.published_article_id &&
      item.source_id &&
      item.original_url &&
      String(item.attribution_text || '').trim() &&
      !String(manualDrafts[item.id] || '').trim()
    )
    const candidates = resume
      ? eligibleQueue.filter(item => resumableIds.has(String(item.id)))
      : eligibleQueue
    const eligible = candidates
      .sort((a, b) =>
        Number(Boolean(researchGate[b.id]?.ready)) - Number(Boolean(researchGate[a.id]?.ready)) ||
        (priorityBatch ? (intelligence.get(b.id)?.priority || 0) - (intelligence.get(a.id)?.priority || 0) : 0)
      )
      .slice(0, 5)

    if (!eligible.length) {
      setAutoBatch(previous => ({
        ...previous,
        running: false,
        message: resume
          ? 'No interrupted or failed stories are currently eligible in the database. Refresh the queue and check whether a draft was already saved.'
          : 'No eligible pending stories without drafts on this page. Select Needs draft to continue.'
      }))
      return
    }

    const confirmation = resume
      ? `Resume ${eligible.length} eligible unfinished stories? The live queue will be checked again before research and saving. Saved drafts will not be repeated.`
      : `Process ${eligible.length} stories sequentially and save screened drafts privately? Facts and rights still require human review. Nothing will be approved or published.`
    if (!window.confirm(confirmation)) return

    batchLock.current = true
    batchStop.current = false
    const eligibleIds = new Set(eligible.map(item => String(item.id)))
    const nextRows = resume
      ? autoBatch.rows.map(row => eligibleIds.has(String(row.id))
        ? { ...row, status: 'Queued', detail: 'Resuming from saved batch progress.' }
        : row)
      : eligible.map(item => ({ id: item.id, title: item.title, status: 'Queued', detail: '', retries: 0 }))

    setAutoBatch({
      running: true,
      rows: nextRows,
      message: resume ? 'Resuming saved batch progress; checking live queue eligibility…' : 'Connecting to local Qwen…'
    })

    try {
      const models = await detectLocalModels()
      if (!models.includes('qwen2.5:3b')) throw new Error('Required local model qwen2.5:3b is not available.')

      await runEditorialBatch({
        items: eligible,
        model: 'qwen2.5:3b',
        polish: batchPolish,
        engine: batchEngine,
        shouldStop: () => batchStop.current || !batchMounted.current,
        onUpdate: row => {
          if (batchMounted.current) {
            setAutoBatch(previous => ({
              ...previous,
              message: row.status + ': ' + row.title,
              rows: previous.rows.map(existing => existing.id === row.id ? { ...existing, ...row } : existing)
            }))
          }
        },
        research: async item => {
          // Always recheck the live queue before spending research/model resources.
          const { data: live, error: lookupError } = await supabase
            .from('newsroom_ingestion_queue')
            .select('id,review_status,rewritten_draft,published_article_id')
            .eq('id', item.id)
            .maybeSingle()
          if (lookupError) throw lookupError
          if (!live || live.review_status !== 'pending' || live.rewritten_draft !== null || live.published_article_id) {
            return { ready: false, reason: 'Story changed or already has a draft.' }
          }

          const cached = researchGate[item.id]
          if (cached?.ready === true && cached.text === String(sourcePaste[item.id] || '').trim() && cached.text) {
            return { ready: true, text: cached.text }
          }

          const { data, error } = await supabase.functions.invoke('news-article-research', {
            method: 'POST',
            body: { item_id: item.id }
          })
          if (error) throw error
          const text = String(data?.research_pack || data?.cleaned || '').trim()
          if (!data?.ok || data.research_ready !== true || !text) {
            return {
              ready: false,
              reason: 'Server research gate did not pass. ' +
                (Array.isArray(data?.limitations) ? data.limitations.join(' ') : '')
            }
          }
          if (batchMounted.current) {
            setResearchGate(previous => ({ ...previous, [item.id]: { ready: true, text } }))
            setSourcePaste(previous => ({ ...previous, [item.id]: text }))
            setSourceReports(previous => ({
              ...previous,
              [item.id]: extractSourceArticle(text, item.title, item.original_url)
            }))
          }
          return { ready: true, text }
        },
        save: async (item, draft, ref) => {
          if (!batchMounted.current) return false
          const links = [...new Set((ref.text.match(/https:\/\/[^\s<>"']+/g) || []))].slice(0, 12)
          const notes = [
            'Automated batch candidate; claims and source independence unverified.',
            ...links.map(url => 'Research reference: ' + url),
            ...(draft.verificationNotes || []).map(note => 'AI verification note (unverified): ' + note)
          ].join('\n').slice(0, 12000)
          return await saveManualDraft(item, draft.body, 'local AI', notes)
        }
      })

      if (batchMounted.current) {
        setAutoBatch(previous => ({
          ...previous,
          message: batchStop.current
            ? 'Stopped after the current story. Unstarted stories remain saved for resumption.'
            : 'Batch finished. Review saved drafts, held stories and any failures.'
        }))
      }
    } catch (error) {
      if (batchMounted.current) {
        setAutoBatch(previous => ({ ...previous, message: error?.message || String(error) }))
      }
    } finally {
      batchLock.current = false
      if (batchMounted.current) setAutoBatch(previous => ({ ...previous, running: false }))
    }
  }

  function analyzeSourceReference(item) {
    const current = String(sourcePaste[item.id] || '').trim()
    if (/THE PRIME MEDIA.*EDITORIAL RESEARCH PACK/i.test(current)) {
      setToolNotice('Research packs must pass the server evidence gate. Use Fetch article + web research to refresh; instructions do not count as evidence.')
      return
    }
    const pasted = String(sourcePaste[item.id] || '').trim()
    const raw = pasted || String(item.source_full_text || item.source_excerpt || '')
    const report = extractSourceArticle(raw, item.title, item.original_url)
    setSourceReports(previous => ({ ...previous, [item.id]: report }))
    setToolNotice(report.cleaned
      ? 'Main article reference extracted. Review it below; this is not an AI-written draft and nothing was saved.'
      : report.notices[0])
  }

  async function copyCleanSourceReference(item) {
    const report = sourceReports[item.id]
    if (!report?.cleaned) return
    try {
      await navigator.clipboard.writeText(`SOURCE REFERENCE (not a publishable draft)\n${item.title || ''}\n${item.original_url || ''}\n\n${report.cleaned}`)
      setToolNotice('Cleaned source reference copied for research. Create your own verified article in the draft editor.')
    } catch { setToolNotice('Clipboard unavailable. Select and copy the reference text shown below.') }
  }

  async function copyBotPrompt(item) {
    const pack = buildResearchPack(item)
    const instructions = [
      'THE PRIME MEDIA — ORIGINAL EDITORIAL ASSISTANT REQUEST',
      'Use only verifiable facts. Research authoritative sources, provide the working URLs, flag discrepancies, and identify what still needs human checking.',
      'Write an original news article when sufficiently supported. Do not invent quotations, figures or timelines and do not merely paraphrase protected reporting.',
      'Return: headline, body, sources for verification, 2-sentence summary, image-search suggestions, and unresolved checks.',
      'Do not claim any image is licensed without inspecting its specific licence.',
      '', pack
    ].join('\n')
    try {
      await navigator.clipboard.writeText(instructions)
      setToolNotice('Prime Bot research prompt copied. Paste it into your chosen writing tool, verify the results, and bring the finished article back to this editor.')
    } catch {
      setToolNotice('Clipboard unavailable. Use the research outline shown in your editor.')
    }
  }

  // Edit an already saved PENDING briefing without losing its attribution.
  // Do not copy this temporary editor state into an already approved item.
  // Saved research is loaded by PrimeSavedResearchDesk; web research is explicit.
  function openPendingEditor(item) {
    if (item.review_status !== 'pending') return
    setManualDrafts(previous => ({
      ...previous,
      [item.id]: previous[item.id] ?? String(item.rewritten_draft || '').trim()
    }))
    setManualEditorId(item.id)
    setExpandedDraftId(item.id)
    setWebsiteBotReports(current => { const next = { ...current }; delete next[item.id]; return next })
    setWebsiteBotUndo(current => { const next = { ...current }; delete next[item.id]; return next })
    setDraftFeedback(null)
  }

  // This writes only a PENDING queue draft. It never approves or publishes.
  // Existing drafts are updated using a compare-and-swap guard to prevent
  // silent overwrites when another editor has saved newer text.
  async function saveManualDraft(item, suppliedText = null, entryType = 'manual', batchNotes = '') {
    if (manualSavingId || fetching || saving || reviewBusyId || preparingId || convertingId) return
    const content = String(suppliedText == null ? manualDrafts[item.id] || '' : suppliedText).trim()
    if (content.length < 80) {
      setDraftFeedback({ id: item.id, type: 'error', text: 'Write at least 80 characters of original, fact-checked editorial content before saving.' })
      return
    }
    // A research pack is an outline, not a verified news story. Never let
    // placeholder sections or raw RSS excerpts pass as publish-ready content.
    const unfinishedMarkers = [
      'SOURCE MATERIAL — FOR VERIFICATION, NOT FOR REPUBLICATION:',
      'ORIGINAL ARTICLE — EDIT AND VERIFY BEFORE SAVING:',
      'Lead — summarize only independently verified facts:',
      '[Lead:', '[Main body:', '[Why this matters:', '[What happens next:',
      'Meta description: [', '[ ] Claims checked',
      'What happened\n\nWhy it matters'
    ]
    if (unfinishedMarkers.some(marker => content.includes(marker))) {
      setDraftFeedback({ id: item.id, type: 'error', text: 'This is still a research outline, not a completed article. Replace template instructions with verified original reporting before saving. Keep source notes outside the article body.' })
      return
    }
    if (item.review_status !== 'pending') {
      setDraftFeedback({ id: item.id, type: 'error', text: 'Only pending items can be edited. Refresh the queue.' })
      return
    }
    if (!item.source_id || !item.original_url || !String(item.attribution_text || '').trim()) {
      setDraftFeedback({ id: item.id, type: 'error', text: 'The item must have a registered source, original URL, and attribution before drafting.' })
      return
    }
    setManualSavingId(item.id)
    setDraftFeedback({ id: item.id, type: 'info', text: 'Saving private manual draft…' })
    try {
      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError || !userData.user) throw new Error('Sign in as an administrator again.')
      const { data: profile, error: profileError } = await supabase.from('profiles').select('role').eq('id', userData.user.id).maybeSingle()
      if (profileError || profile?.role !== 'admin') throw new Error('Administrator access required.')
      const { data: source, error: sourceError } = await supabase.from('newsroom_news_sources')
        .select('usage_permission,enabled').eq('id', item.source_id).maybeSingle()
      if (sourceError || !source || source.usage_permission !== 'approved' || !source.enabled) {
        throw new Error('This news source is not approved and enabled for editorial processing.')
      }
      const time = new Date().toISOString()
      const oldNotes = item.review_notes == null ? null : String(item.review_notes)
      const isRevision = item.rewritten_draft !== null
      const noteLabel = entryType === 'local AI' ? 'LOCAL AI-ASSISTED' : isRevision ? 'REVISED' : 'MANUAL'
      const manualNote = `[${noteLabel} DRAFT — ${time}] Edited by administrator ${userData.user.id}. Claims, content rights and attribution still require review before approval.`
      const appendedNote = batchNotes ? `${manualNote}\n${batchNotes}` : manualNote
      const nextNotes = oldNotes ? `${oldNotes}\n\n${appendedNote}` : appendedNote
      const attribution = String(item.attribution_text).trim()
      const ending = `\n\n${attribution}`
      const articleText = content.endsWith(ending)
        ? content.slice(0, -ending.length).trim()
        : content
      const savedText = `${articleText}\n\n${attribution}`
      let query = supabase.from('newsroom_ingestion_queue').update({
        rewritten_draft: savedText,
        review_notes: nextNotes,
        updated_at: time
      }).eq('id', item.id).eq('review_status', 'pending')
      query = isRevision
        ? query.eq('rewritten_draft', item.rewritten_draft)
        : query.is('rewritten_draft', null)
      query = oldNotes == null ? query.is('review_notes', null) : query.eq('review_notes', oldNotes)
      const { data: saved, error: saveError } = await query.select('id').maybeSingle()
      if (saveError) throw saveError
      if (!saved) throw new Error('Draft was not saved. Check Supabase row permissions (RLS), or refresh because another editor changed this item.')
      setManualEditorId(null)
      setManualDrafts(prev => { const next = { ...prev }; delete next[item.id]; return next })
      if (queueStatusFilter === 'needs_draft') setQueueStatusFilter('needs_review')
      else await loadQueue()
      setExpandedDraftId(item.id)
      setDraftFeedback({ id: item.id, type: 'success', text: 'Editorial draft saved privately. Complete the readiness checklist before converting to a website draft. Nothing was approved or published.' })
      return true
    } catch (error) {
      setDraftFeedback({ id: item.id, type: 'error', text: `Could not save manual draft: ${error.message}` })
      return false
    } finally {
      setManualSavingId(null)
    }
  }

  // Phase 17D: save a private photo plan for pending or approved stories.
  // The plan remains in private review notes; this does not attach or publish an image.
  async function savePhotoPlan(item, note) {
    if (batchLock.current || !['pending', 'approved'].includes(item?.review_status)) {
      throw new Error('Refresh the queue and check that the story is pending or approved.')
    }

    const photoNote = String(note ?? '').trim()
    const marker = '[PHOTO PLAN \u2014 editor checked; not attached]'
    if (!photoNote.startsWith(marker) ||
        !photoNote.includes('\nOriginal image: ') ||
        !photoNote.includes('\nSource page: ') ||
        !photoNote.includes('\nCredit: ') ||
        !photoNote.includes('\nLicence: ') ||
        !photoNote.includes('\nImage context: ') ||
        !photoNote.includes('\nFile: ')) {
      throw new Error('The selected photograph plan is incomplete. Re-select a candidate with verified source and licence details.')
    }

    const { data: auth, error: authError } = await supabase.auth.getUser()
    if (authError || !auth.user) throw new Error('Sign in again.')

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', auth.user.id)
      .maybeSingle()

    if (profileError || profile?.role !== 'admin') {
      throw new Error('Administrator access required.')
    }

    // A plan may be saved after approval, but never against an already published article.
    if (item.published_article_id) {
      const { data: article, error: articleError } = await supabase
        .from('articles')
        .select('id,status')
        .eq('id', item.published_article_id)
        .maybeSingle()

      if (articleError) throw articleError
      if (!article) throw new Error('The linked website article could not be found.')
      if (article.status !== 'draft') {
        throw new Error('A photo plan can only be updated while the linked website article is an unpublished draft.')
      }
    }

    const old = item.review_notes ?? null
    const now = new Date().toISOString()
    const nextNotes = [old, photoNote, `Recorded ${now} by ${auth.user.id}`]
      .filter(Boolean)
      .join('\n\n')

    let query = supabase
      .from('newsroom_ingestion_queue')
      .update({ review_notes: nextNotes, updated_at: now })
      .eq('id', item.id)
      .eq('review_status', item.review_status)

    // Protect the article link as well as the notes from stale concurrent updates.
    query = item.published_article_id
      ? query.eq('published_article_id', item.published_article_id)
      : query.is('published_article_id', null)

    query = old === null
      ? query.is('review_notes', null)
      : query.eq('review_notes', old)

    const { data, error } = await query
      .select('id,review_notes')
      .maybeSingle()

    if (error || !data) {
      throw new Error(error?.message || 'The queue record changed. Refresh the queue and save the photo plan again.')
    }

    setQueue(previous => previous.map(row =>
      row.id === item.id
        ? { ...row, review_notes: data.review_notes }
        : row
    ))
  }
  // Link registered media to pending or approved stories.
  // Existing linked articles must still be unpublished drafts.
  async function saveSelectedMedia(item, photo) {
    if (photo.automatic_photo && (item.review_status !== 'pending' || item.published_article_id || item.selected_media_id)) {
      throw new Error('Automatic attachment is restricted to pending stories without a selected image.')
    }
    if (batchLock.current || !['pending', 'approved'].includes(item.review_status)) {
      throw new Error('Refresh the queue and check the story status first.')
    }

    const mediaId = String(photo?.hero_image_media_id || '')
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(mediaId)) {
      throw new Error('A valid verified media ID is required.')
    }

    const {data: auth, error: authError} = await supabase.auth.getUser()
    if (authError || !auth.user) throw new Error('Sign in again.')

    const {data: profile, error: profileError} = await supabase
      .from('profiles')
      .select('role')
      .eq('id', auth.user.id)
      .maybeSingle()

    if (profileError || profile?.role !== 'admin') {
      throw new Error('Administrator access required.')
    }

    if (item.published_article_id) {
      const {data: article, error: articleError} = await supabase
        .from('articles')
        .select('id,status')
        .eq('id', item.published_article_id)
        .maybeSingle()

      if (articleError) throw articleError
      if (!article) throw new Error('Linked website article could not be found.')
      if (article.status !== 'draft') {
        throw new Error('Only unpublished drafts can receive a new photograph.')
      }
    }

    const {data: media, error: mediaError} = await supabase
      .from(TABLE)
      .select('id,object_path,source_page,credit,licence,licence_url,alt_text,caption,rights_status')
      .eq('id', mediaId)
      .maybeSingle()

    if (mediaError) throw mediaError
    if (!media || !media.object_path) {
      throw new Error('The selected photograph has no registered storage object.')
    }

    let update = supabase
      .from('newsroom_ingestion_queue')
      .update({
        selected_media_id: mediaId,
        updated_at: new Date().toISOString()
      })
      .eq('id', item.id)
      .eq('review_status', item.review_status)

    if (photo.automatic_photo) {
      update = update.is('selected_media_id', null)
    }

    if (item.published_article_id) {
      update = update.eq('published_article_id', item.published_article_id)
    } else {
      update = update.is('published_article_id', null)
    }

    const {data, error} = await update
      .select('id,selected_media_id')
      .maybeSingle()

    if (error || !data) {
      throw new Error(error?.message || 'Queue record changed. Refresh and retry.')
    }

    setQueue(previous => previous.map(row =>
      row.id === item.id
        ? {...row, selected_media_id: data.selected_media_id}
        : row
    ))
    setQueueMedia(previous => ({ ...previous, [media.id]: media }))
  }

  // The form stores a human editor's review notes separately from the AI's notes.
  function patchReviewForm(itemId, patch) {
    setReviewForms(previous => ({
      ...previous,
      [itemId]: {
        notes: '',
        factsChecked: false,
        rightsChecked: false,
        attributionChecked: false,
        headlineComplete: false,
        articleComplete: false,
        visualPlanComplete: false,
        seoPlanComplete: false,
        ...(previous[itemId] || {}),
        ...patch
      }
    }))
  }

  async function decideReview(item, decision) {
    if (reviewBusyId || preparingId || fetching || saving || queueLoading || convertingId) return
    if (item.review_status !== 'pending') {
      setReviewFeedback({ id: item.id, type: 'error', text: 'This item is no longer pending. Refresh the queue.' })
      return
    }

    const form = reviewForms[item.id] || {}
    const notes = String(form.notes || '').trim()
    const approving = decision === 'approved'
    const hasDraft = typeof item.rewritten_draft === 'string' && item.rewritten_draft.trim().length > 0
    const readyChecks = form.headlineComplete && form.articleComplete && form.visualPlanComplete &&
      form.factsChecked && form.rightsChecked && form.attributionChecked
    const minimumDraftLength = 250

    if (approving && (!hasDraft || item.rewritten_draft.trim().length < minimumDraftLength || !readyChecks)) {
      setReviewFeedback({ id: item.id, type: 'error', text: 'Not ready: save a substantial article draft and complete all six editorial readiness checks.' })
      return
    }

    if (notes.length < (approving ? 15 : 10)) {
      setReviewFeedback({
        id: item.id,
        type: 'error',
        text: approving
          ? 'Explain what you verified in at least 15 characters.'
          : 'Add a rejection reason of at least 10 characters.'
      })
      return
    }
    if (approving && (!hasDraft || !form.factsChecked || !form.rightsChecked || !form.attributionChecked)) {
      setReviewFeedback({
        id: item.id,
        type: 'error',
        text: 'Approval requires a prepared draft and all three human verification checks.'
      })
      return
    }
    if (!['approved', 'rejected'].includes(decision)) return

    setReviewBusyId(item.id)
    setReviewFeedback({ id: item.id, type: 'info', text: 'Saving editorial decision…' })

    try {
      const { data: authData, error: authError } = await supabase.auth.getUser()
      if (authError) throw authError
      const editorId = authData.user?.id
      if (!editorId) throw new Error('Your administrator session has expired. Sign in again.')

      if (approving) {
        if (!item.source_id) throw new Error('This article has no registered source. Approval was blocked.')
        const { data: source, error: sourceError } = await supabase
          .from('newsroom_news_sources')
          .select('usage_permission,enabled')
          .eq('id', item.source_id)
          .maybeSingle()
        if (sourceError) throw sourceError
        if (!source || source.usage_permission !== 'approved' || !source.enabled) {
          throw new Error('The source is not currently approved and enabled. Approval was blocked.')
        }
        if (!item.original_url || !String(item.attribution_text || '').trim()) {
          throw new Error('Source attribution is incomplete. Approval was blocked.')
        }
      }

      const time = new Date().toISOString()
      const existingNotes = String(item.review_notes || '').trim()
      const decisionNote = [
        `[${decision.toUpperCase()} — ${time}]`,
        `Editorial review by ${editorId}: ${notes}`,
        approving ? 'Human readiness checks recorded: headline, substantial article, visuals plan, facts, content rights, and attribution. Final publication fields and image setup still require checking in Articles.' : 'Rejected for further editorial consideration.'
      ].join('\n')
      const combinedNotes = existingNotes
        ? `${existingNotes}\n\n${decisionNote}`
        : decisionNote

      let request = supabase
        .from('newsroom_ingestion_queue')
        .update({
          review_status: decision,
          review_notes: combinedNotes,
          reviewed_by: editorId,
          reviewed_at: time,
          updated_at: time
        })
        .eq('id', item.id)
        .eq('review_status', 'pending')
      // Preserve notes entered by another editor while this form was open.
      request = item.review_notes == null
        ? request.is('review_notes', null)
        : request.eq('review_notes', item.review_notes)

      if (approving) request = request.not('rewritten_draft', 'is', null)

      const { data: saved, error: saveError } = await request
        .select('id,review_status,reviewed_at')
        .maybeSingle()
      if (saveError) throw saveError
      if (!saved) throw new Error('The item changed or permission was denied. Refresh and review it again.')

      setReviewFeedback({
        id: item.id,
        type: 'success',
        text: decision === 'approved'
          ? 'Readiness checks recorded. Article can now be converted to an UNPUBLISHED website draft. Complete remaining website publication fields and publish separately in Articles.'
          : 'Rejected in the private review queue. No public article was changed.'
      })
      setReviewForms(previous => {
        const next = { ...previous }
        delete next[item.id]
        return next
      })
      setOpenReviewId(null)
      // Show the approved item immediately so the next editorial step is easy to find.
      setQueueStatusFilter(decision)
      if (queueStatusFilter === decision) await loadQueue()
    } catch (error) {
      setReviewFeedback({ id: item.id, type: 'error', text: `Editorial decision failed: ${error?.message || 'Unknown error'}` })
    } finally {
      setReviewBusyId(null)
    }
  }

  // Part 55: Convert a HUMAN-approved private queue item into an unpublished article.
  // All authorization, review checks, duplicate protection and insertion occur
  // atomically inside the database RPC installed in Part 55A.
  async function createWebsiteDraft(item) {
    if (convertingId || preparingId || reviewBusyId || fetching || saving || queueLoading) return

    if (item.review_status !== 'approved') {
      setConversionFeedback({
        id: item.id, type: 'error',
        text: 'This manual conversion control requires an approved queue item. The automatic mode uses the separate verified-revision system handoff.'
      })
      return
    }

    if (item.published_article_id && !item.selected_media_id) {
      setConversionFeedback({
        id: item.id,
        type: 'info',
        text: 'This story already has a website article. Select a verified photograph first, then apply it to the existing draft.'
      })
      return
    }

    const category = draftCategories[item.id] || suggestedCategory(intelligence.get(item.id))
    if (!ARTICLE_CATEGORIES.includes(category)) {
      setConversionFeedback({ id: item.id, type: 'error', text: 'Choose a valid article category.' })
      return
    }

    const confirmation = item.published_article_id
      ? 'Attach the selected verified photograph to the existing unpublished website draft?'
      : `Create an UNPUBLISHED website draft in the “${category}” category from this approved briefing?`

    if (!window.confirm(confirmation)) return

    setConvertingId(item.id)
    setConversionFeedback({
      id: item.id,
      type: 'info',
      text: item.published_article_id
        ? 'Updating the existing unpublished website draft…'
        : 'Creating an unpublished website draft…'
    })

    try {
      const { data: userResult, error: userError } = await supabase.auth.getUser()
      if (userError) throw userError
      if (!userResult.user?.id) throw new Error('Please sign in again as an administrator.')

      if (item.published_article_id) {
        const {data: linkedArticle, error: linkedArticleError} = await supabase
          .from('articles')
          .select('id,status')
          .eq('id', item.published_article_id)
          .maybeSingle()

        if (linkedArticleError) throw linkedArticleError
        if (!linkedArticle) throw new Error('The linked website article no longer exists.')
        if (linkedArticle.status !== 'draft') {
          throw new Error('Photographs can only be attached to existing unpublished drafts.')
        }
      }

      let heroImageUrl = null

      if (item.selected_media_id) {
        const { data: selectedMedia, error: selectedMediaError } =
          await supabase
            .from(TABLE)
            .select('id,object_path,alt_text,caption,credit,licence,licence_url,source_page')
            .eq('id', item.selected_media_id)
            .maybeSingle()

        if (selectedMediaError) throw selectedMediaError

        if (!selectedMedia) {
          throw new Error('Selected photograph not found in verified media library.')
        }

        if (!selectedMedia.object_path) {
          throw new Error('Verified photograph has no storage object path.')
        }

        const { data: publicImageData } = supabase.storage
          .from(BUCKET)
          .getPublicUrl(selectedMedia.object_path)

        const storageUrl = publicImageData?.publicUrl

        if (!storageUrl) {
          throw new Error('Could not generate the photograph URL.')
        }

        const expectedOrigin = new URL(import.meta.env.VITE_SUPABASE_URL).origin
        const parsedImageUrl = new URL(storageUrl)

        if (parsedImageUrl.protocol !== 'https:' || parsedImageUrl.origin !== expectedOrigin) {
          throw new Error('Photograph URL does not match the configured Supabase project.')
        }

        heroImageUrl = mediaPhoto(selectedMedia, storageUrl).hero_image
      }

      const { data, error } = await supabase.rpc(
        'newsroom_convert_approved_to_draft_with_media',
        {
          p_queue_id: item.id,
          p_category: category,
          p_hero_image_url: heroImageUrl
        }
      )
      if (error) throw error
      if (!data || data.ok !== true || !data.article_id) {
        throw new Error(data?.message || 'Supabase did not confirm draft creation.')
      }

      // The RPC returns an existing link on repeated requests instead of
      // making duplicate articles. Do not assume a linked article is still a draft.
      const outcome = data.already_converted
        ? (data.media_attached
            ? 'Existing unpublished draft updated with the verified photograph.'
            : 'This queue item was already linked to a website article. No duplicate was created.')
        : (data.media_attached
            ? 'Website draft created with its verified featured photograph.'
            : 'Website article created as a DRAFT without a featured photograph.')

      setConversionFeedback({
        id: item.id,
        type: 'success',
        articleId: String(data.article_id),
        text: `${outcome} The website article is saved as an unpublished draft.`
      })

      // Refresh both workspaces after the database confirms draft creation.
      // Refresh failures must not be reported as conversion failures: the RPC has
      // already committed the draft, so the success state remains authoritative.
      const refreshTasks = [loadQueue()]
      if (typeof onRefreshArticles === 'function') refreshTasks.push(onRefreshArticles())
      const refreshResults = await Promise.allSettled(refreshTasks)
      const refreshFailed = refreshResults.some(result => result.status === 'rejected')
      if (refreshFailed) {
        setConversionFeedback(current => current?.id === item.id && current.type === 'success'
          ? { ...current, text: `${current.text} The draft was created, but a list refresh failed. Use Refresh articles in the Articles workspace.` }
          : current)
      }
    } catch (error) {
      setConversionFeedback({
        id: item.id,
        type: 'error',
        text: `Unable to create website draft: ${error?.message || 'Unknown error'}`
      })
    } finally {
      setConvertingId(null)
    }
  }

  // Check an existing, detailed editorial-work record associated with the queue.
  // The RPC validates newsroom_editorial_work, not the short RSS briefing.
  // This is read-only; approval and publishing remain separate operations.
  async function checkLinkedEditorialReadiness(item) {
    if (readinessBusyId || !item.published_article_id) return
    setReadinessBusyId(item.id)
    setReadinessReports(previous => ({ ...previous, [item.id]: null }))
    try {
      const { data: work, error: lookupError } = await supabase
        .from('newsroom_editorial_work')
        .select('id,editorial_status')
        .eq('queue_id', item.id)
        .maybeSingle()
      if (lookupError) throw new Error(`Editorial work lookup failed: ${lookupError.message}`)
      if (!work?.id) {
        setReadinessReports(previous => ({
          ...previous,
          [item.id]: {
            ready: false,
            issues: [{ field: 'editorial_work', message: 'No detailed editorial work is linked to this story yet. Complete editing, verification, citations and SEO in the editorial workspace before publication.' }]
          }
        }))
        return
      }
      const { data, error } = await supabase.functions.invoke('news-editorial-draft', {
        method: 'POST',
        body: { action: 'check_readiness', work_id: work.id }
      })
      if (error) {
        let message = error.message || 'Readiness service unavailable.'
        try {
          const details = await error.context?.clone?.().json()
          if (details?.error) message = details.error
        } catch { /* Preserve the existing error message. */ }
        throw new Error(message)
      }
      if (!data?.ok || typeof data.ready !== 'boolean') {
        throw new Error(data?.error || 'The server returned an invalid readiness report.')
      }
      setReadinessReports(previous => ({ ...previous, [item.id]: data }))
    } catch (error) {
      setReadinessReports(previous => ({
        ...previous,
        [item.id]: { ready: false, error: error.message || 'Could not validate readiness.' }
      }))
    } finally {
      setReadinessBusyId(null)
    }
  }

  async function saveSettings(event) {
    event.preventDefault()
    if (!settings || saving) return

    const publisherName = String(settings.automated_publisher_name || '').trim()
    if (settings.automated_publisher_available && (!publisherName || publisherName.length > 100 || /[\u0000-\u001f\u007f]/.test(publisherName))) {
      setMessage('Enter an automated publisher name between 1 and 100 characters.')
      return
    }
    const fetchInterval = Number(settings.fetch_interval_minutes)
    const editorialInterval = Number(settings.editorial_interval_minutes || 60)
    if (!Number.isInteger(fetchInterval) || fetchInterval < 15 || fetchInterval > 1440) {
      setMessage('Scheduled RSS interval must be a whole number between 15 and 1440 minutes.')
      return
    }
    if (!Number.isInteger(editorialInterval) || editorialInterval < 2 || editorialInterval > 1440) {
      setMessage('Scheduled AI preparation interval must be a whole number between 2 and 1440 minutes.')
      return
    }

    setSaving(true)
    setMessage('')
    try {
      // Confirm a change to the live automatic-publication policy.
      if (settings.publishing_mode === 'automatic') {
        const { data: savedMode, error: modeError } = await supabase.from('newsroom_automation_settings').select('publishing_mode').eq('id', 1).maybeSingle()
        if (modeError) throw modeError
        if (savedMode?.publishing_mode !== 'automatic' && !window.confirm('Enable automatic authorization of eligible complete articles? If the due-publication service is active, future eligible stories may become public without a human approval click. Manual editing remains available.')) {
          setMessage('Automatic publication policy was not changed.')
          return
        }
      }
      const { error } = await supabase.from('newsroom_automation_settings').update({
        // This stores the administrator's desired publishing policy.
        // It does not itself deploy or activate the server-side publishing worker.
        automation_enabled: Boolean(settings.automation_enabled),
        ...(settings.automated_publisher_available ? { automated_publisher_name: publisherName } : {}),
        approval_mode: settings.publishing_mode === 'automatic' ? 'automatic' : 'manual',
        publishing_mode: ['automatic', 'manual'].includes(settings.publishing_mode)
          ? settings.publishing_mode
          : 'manual',
        fetch_interval_minutes: fetchInterval,
        editorial_auto_enabled: Boolean(settings.editorial_auto_enabled),
        editorial_interval_minutes: editorialInterval,
        updated_at: new Date().toISOString()
      }).eq('id', 1)
      if (error) throw error
      setSettings(previous => previous ? ({
        ...previous,
        automated_publisher_name: publisherName,
        approval_mode: previous.publishing_mode === 'automatic' ? 'automatic' : 'manual',
        publishing_mode: ['automatic', 'manual'].includes(previous.publishing_mode)
          ? previous.publishing_mode
          : 'manual',
        editorial_auto_enabled: Boolean(previous.editorial_auto_enabled),
        editorial_interval_minutes: editorialInterval
      }) : previous)
      const savedMessages = ['Preferences saved.']
      savedMessages.push(settings.automation_enabled
        ? `Scheduled RSS collection is enabled with a ${fetchInterval}-minute interval once its Supabase cron job is configured.`
        : 'RSS collection is disabled.')
      savedMessages.push(settings.editorial_auto_enabled
        ? `Scheduled AI editorial preparation is enabled with a ${editorialInterval}-minute interval once its separate Supabase cron job is configured; it operates independently of RSS collection.`
        : 'Scheduled AI editorial preparation is disabled.')
      savedMessages.push(settings.publishing_mode === 'automatic' ? 'Automatic policy saved. Only eligible complete reports can be system-authorized; the due-publication service must be configured separately.' : 'Human approval remains mandatory in this mode.')
      setMessage(savedMessages.join(' '))
    } catch (error) {
      setMessage(`Failed to save preferences: ${error.message}`)
    } finally {
      setSaving(false)
    }
  }

  async function addSource(event) {
    event.preventDefault()
    if (saving) return
    const name = draft.name.trim()
    const feed = draft.feed_url.trim()
    const homepage = draft.source_homepage.trim()
    try {
      validHttpsUrl(feed, 'Feed URL')
      if (homepage) validHttpsUrl(homepage, 'Source homepage')
    } catch (error) {
      setMessage(`Check source URLs: ${error.message}`)
      return
    }
    if (name.length < 2) { setMessage('Enter a source name of at least 2 characters.'); return }
    setSaving(true)
    setMessage('')
    try {
      const { error } = await supabase.from('newsroom_news_sources').insert({
        name,
        feed_url: feed,
        source_homepage: homepage || null,
        source_type: draft.source_type,
        notes: draft.notes.trim(),
        usage_permission: 'unverified',
        enabled: false,
        attribution_required: true,
        public_wire_enabled: false
      })
      if (error) throw error
      setDraft({ name: '', feed_url: '', source_homepage: '', source_type: 'rss', notes: '' })
      await reload()
      setMessage('Source added as unverified and disabled. Review its terms before approving usage.')
    } catch (error) {
      setMessage(`Could not add source: ${error.message}`)
    } finally {
      setSaving(false)
    }
  }

  async function updateSource(source, changes) {
    if (saving) return
    const next = { ...source, ...changes }
    // Public headlines require an enabled source with documented usage approval.
    if (!next.enabled || next.usage_permission !== 'approved' || next.source_type !== 'rss') next.public_wire_enabled = false
    // The Part 46 database also enforces this condition.
    if (next.enabled && next.usage_permission !== 'approved') {
      setMessage('Approve source usage rights before enabling a source.')
      return
    }
    const revokeFullTextAuthorization = Object.prototype.hasOwnProperty.call(changes, 'usage_permission') && next.usage_permission !== 'approved'
    const nextNotes = revokeFullTextAuthorization ? editableRightsNotes(source.notes) : source.notes
    setSaving(true)
    setMessage('')
    try {
      const updatePayload = {
        usage_permission: next.usage_permission,
        enabled: next.enabled,
        attribution_required: next.attribution_required,
        public_wire_enabled: Boolean(next.public_wire_enabled),
        updated_at: new Date().toISOString()
      }
      if (revokeFullTextAuthorization) Object.assign(updatePayload, {
        notes: nextNotes, full_text_research_allowed: false,
        commercial_republication_allowed: false, image_reuse_allowed: false
      })
      const { data, error } = await supabase.from('newsroom_news_sources').update(updatePayload).eq('id', source.id).select().single()
      if (error) throw error
      if (!data) throw new Error('Publisher update was not confirmed.')
      const updated = data
      setSources(previous => previous.map(item => item.id === source.id ? updated : item))
      if (revokeFullTextAuthorization) setSourceEdits(previous => ({ ...previous, [source.id]: sourceEditDefaults(updated) }))
      setMessage(revokeFullTextAuthorization
        ? `Updated ${source.name}. Full-text research authorization was cleared because source usage is no longer approved.`
        : `Updated ${source.name}.`)
    } catch (error) {
      setMessage(`Unable to update ${source.name}: ${error.message}`)
    } finally {
      setSaving(false)
    }
  }


  async function saveSourceDetails(source) {
    if (saving) return
    const edit = sourceEdits[source.id] || sourceEditDefaults(source)
    let homepage = null
    let evidenceUrl = String(edit.rights_evidence_url || '').trim()
    const priority = Number(edit.research_priority)
    try {
      if (!Number.isInteger(priority) || priority < 1 || priority > 1000) throw new Error('Research priority must be an integer between 1 and 1000.')
      homepage = validHttpsUrl(edit.source_homepage, 'Publisher homepage')
      if (edit.full_text_authorized || edit.full_text_reuse_authorized || edit.image_reuse_authorized) {
        if (source.usage_permission !== 'approved') throw new Error('Approve documented source usage before granting additional rights.')
        if (!evidenceUrl) throw new Error('Add a documented rights reference before enabling additional permissions.')
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(evidenceUrl)) evidenceUrl = validHttpsUrl(evidenceUrl, 'Written permission / licence evidence URL')
      }
    } catch (error) {
      setMessage(error.message)
      return
    }
    const notes = composeSourceNotes({ ...edit, rights_evidence_url: evidenceUrl })
    setSaving(true)
    setMessage('')
    try {
      const { data, error } = await supabase.from('newsroom_news_sources').update({
        source_homepage: homepage,
        notes,
        full_text_research_allowed: Boolean(edit.full_text_authorized),
        commercial_republication_allowed: Boolean(edit.full_text_reuse_authorized),
        image_reuse_allowed: Boolean(edit.image_reuse_authorized),
        rights_reference: evidenceUrl || null,
        research_priority: priority,
        updated_at: new Date().toISOString()
      }).eq('id', source.id).select().single()
      if (error) throw error
      if (!data) throw new Error('Publisher update was not confirmed.')
      const updated = data
      setSources(previous => previous.map(item => item.id === source.id ? updated : item))
      setSourceEdits(previous => ({
        ...previous,
        [source.id]: sourceEditDefaults(updated)
      }))
      setMessage(edit.full_text_authorized || edit.full_text_reuse_authorized || edit.image_reuse_authorized
        ? `Saved ${source.name}. Additional text/image permissions are recorded against the linked evidence URL; publication and republication rights remain separate.`
        : `Saved ${source.name}. Full-text extraction remains disabled unless separately authorized.`)
    } catch (error) {
      setMessage(`Unable to save publisher details for ${source.name}: ${error.message}`)
    } finally {
      setSaving(false)
    }
  }

  async function deleteSource(source) {
    if (saving || !window.confirm(`Remove news source "${source.name}"? This only deletes the source registration.`)) return
    setSaving(true)
    setMessage('')
    try {
      const { error } = await supabase.from('newsroom_news_sources').delete().eq('id', source.id)
      if (error) throw error
      setSources(previous => previous.filter(item => item.id !== source.id))
      setMessage(`Removed ${source.name}.`)
    } catch (error) {
      setMessage(`Unable to remove source: ${error.message}`)
    } finally {
      setSaving(false)
    }
  }

  function runResearchIntegrityCheck(item) {
    const evidence = getResearchEvidence(item, researchGate, sourcePaste)
    if (!evidence.text.trim()) {
      setArticleResearchFeedback(previous => ({ ...previous, [item.id]: 'No research text is available. Fetch authorized research or add permitted reference notes first.' }))
      return
    }
    const report = screenResearchEvidence(item, evidence.text, { origin: evidence.origin })
    setIntegrityReports(previous => ({ ...previous, [item.id]: report }))
  }

  // These numbers describe only the currently loaded page.
  const queuePipeline = {
    awaitingDraft: queue.filter(item => item.review_status === 'pending' && !String(item.rewritten_draft || '').trim()).length,
    awaitingReview: queue.filter(item => item.review_status === 'pending' && Boolean(String(item.rewritten_draft || '').trim())).length,
    approvedUnconverted: queue.filter(item => item.review_status === 'approved' && !item.published_article_id).length,
    linkedArticles: queue.filter(item => Boolean(item.published_article_id)).length
  }
  const visibleQueue = queue.filter(item => {
    if (item.id === manualEditorId || item.id === openReviewId || item.id === openPhotoToolsId) return true
    const botFocusMatch = workspaceTab !== 'bot' || !botFocusedOnly || (item.review_status === 'pending' && !item.published_article_id)
    const meta = intelligence.get(item.id)
    return botFocusMatch && (intelligenceCategory === 'all' || meta?.category === intelligenceCategory) && (!relatedOnly || Boolean(meta?.related.length))
  }).sort((a,b) => {
    if (intelligenceSort === 'priority') return (intelligence.get(b.id)?.priority || 0) - (intelligence.get(a.id)?.priority || 0)
    if (intelligenceSort === 'duplicates') {
      const count = item => (intelligence.get(item.id)?.related || []).filter(match => match.kind !== 'Related coverage').length
      return count(b) - count(a) || (intelligence.get(b.id)?.priority || 0) - (intelligence.get(a.id)?.priority || 0)
    }
    return 0
  })

  // Source material is private research data. Neither images nor full text are
  // automatically copied into the article or treated as licensed for publication.
  function approvedReuse(value) {
    return typeof value === 'string' && value.trim().toLowerCase() === 'approved'
  }

  function safeImageCandidates(value) {
    if (!Array.isArray(value)) return []
    return value.slice(0, 5).map(candidate => {
      const raw = typeof candidate === 'string' ? candidate : candidate?.url || candidate?.src || ''
      try {
        const url = new URL(raw)
        if (url.protocol !== 'https:' || url.username || url.password || url.port || !url.hostname.includes('.')) return null
        return url.toString()
      } catch { return null }
    }).filter(Boolean)
  }

  const publishedCount = publishingItems.filter(item => item.article_status === 'published').length
  const scheduledItems = publishingItems.filter(item => item.article_status !== 'published' && item.workflow_status === 'scheduled')
  const approvedItems = publishingItems.filter(item => item.article_status !== 'published' && item.workflow_status === 'approved')
  const reviewItems = publishingItems.filter(item => item.article_status !== 'published' && ['pending_review', 'changes_requested'].includes(item.workflow_status))
  const overdueItems = scheduledItems.filter(item => item.scheduled_at && Date.parse(item.scheduled_at) <= Date.now())
  const upcomingItems = [...scheduledItems].sort((a, b) => (Date.parse(a.scheduled_at) || 0) - (Date.parse(b.scheduled_at) || 0)).slice(0, 12)
  const kenyaTime = timestamp => timestamp
    ? new Date(timestamp).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'short' })
    : 'Not specified'

  const nextDraftItem = queue.find(item => item.review_status === 'pending' && !String(item.rewritten_draft || '').trim())
  const workspaceTabs = [
    ['inbox', 'Inbox & Stories', null],
    ['bot', 'Qwen Editor', null],
    ['settings', 'Sources & Settings', sources.length]
  ]
  function goToWorkspace(tab) {
    setWorkspaceTab(tab)
    window.requestAnimationFrame(() => {
      document.getElementById('prime-workspace-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  const fieldStyle = { width: '100%', padding: '10px 12px', border: '1px solid #cbd5e1', borderRadius: 8 }
  return (
    <section className="admin-panel" id="news-sources-heading" style={{ padding: 24, marginBottom: 24 }}>
      <section aria-label="Cloud newsroom automation overview" style={{padding:18,border:'1px solid #c7d2fe',borderRadius:14,marginBottom:18,display:'grid',gap:14,background:'linear-gradient(135deg,#f8faff 0%,#ffffff 100%)'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:12,flexWrap:'wrap'}}>
          <div>
            <span style={{fontSize:11,fontWeight:800,letterSpacing:1.2,color:'#4f46e5'}}>PRIMARY AUTOMATION · SUPABASE CLOUD</span>
            <h3 style={{margin:'5px 0 4px',fontSize:20,color:'#172554'}}>Cloud newsroom operations</h3>
            <p style={{margin:0,fontSize:13,color:'#475569'}}>RSS collection and scheduled AI preparation run on Supabase independently of this browser when their server schedules are configured.</p>
          </div>
          <button type="button" className="admin-button admin-light" onClick={() => goToWorkspace('settings')}>Automation settings</button>
        </div>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(165px,1fr))',gap:10}}>
          <div style={{padding:12,border:'1px solid #dbeafe',borderRadius:10,background:'#fff'}}>
            <small style={{display:'block',color:'#64748b'}}>RSS collection setting</small>
            <strong style={{display:'block',fontSize:17,color:settings?.automation_enabled?'#047857':'#b45309'}}>{settings ? (settings.automation_enabled?'Enabled':'Disabled') : 'Loading…'}</strong>
            <small>Last recorded: {settings?.last_scheduled_fetch_at ? new Date(settings.last_scheduled_fetch_at).toLocaleString() : 'No run recorded'}</small>
          </div>
          <div style={{padding:12,border:'1px solid #dbeafe',borderRadius:10,background:'#fff'}}>
            <small style={{display:'block',color:'#64748b'}}>Cloud AI preparation</small>
            <strong style={{display:'block',fontSize:17,color:settings?.editorial_auto_enabled?'#047857':'#b45309'}}>{settings ? (settings.editorial_auto_enabled?'Enabled':'Disabled') : 'Loading…'}</strong>
            <small>Mode: {settings?.publishing_mode || 'Not configured'}</small>
          </div>
          <div style={{padding:12,border:'1px solid #dbeafe',borderRadius:10,background:'#fff'}}>
            <small style={{display:'block',color:'#64748b'}}>Last AI worker run</small>
            <strong style={{display:'block',fontSize:17,color:settings?.last_editorial_run_status==='success'?'#047857':settings?.last_editorial_run_status==='failed'?'#b91c1c':settings?.last_editorial_run_status==='partial'?'#b45309':'#334155'}}>{settings?.last_editorial_run_status || 'Not recorded'}</strong>
            <small>{settings?.last_editorial_run_at ? new Date(settings.last_editorial_run_at).toLocaleString() : 'No completed run recorded'}</small>
          </div>
          <div style={{padding:12,border:'1px solid #dbeafe',borderRadius:10,background:'#fff'}}>
            <small style={{display:'block',color:'#64748b'}}>Latest AI execution</small>
            <strong style={{display:'block',fontSize:17}}>{runLog?.[0] ? `${Number(runLog[0].drafted)||0} initial drafts / briefings` : 'No run logged'}</strong>
            <small>{runLog?.[0] ? `${Number(runLog[0].held)||0} held · ${Number(runLog[0].error_count)||0} errors` : 'Execution history is empty'}</small>
            {runLog?.[0] && <small style={{display:'block'}}>Briefings: {runLog[0].details?.briefings_saved ?? 'Not reported'} · Article drafts: {runLog[0].details?.article_drafts_saved ?? 'Not reported'} · Local AI pending: {runLog[0].details?.local_jobs_pending ?? 'Not reported'}</small>}
            {runLog?.[0] && <small style={{display:'block'}}>Research ready: {runLog[0].details?.research_ready ?? 'Not reported'} · Research held: {runLog[0].details?.research_held ?? 'Not reported'} · Editorial work created: {runLog[0].details?.editorial_work_created ?? 'Not reported'}</small>}
            {runLog?.[0] && <small style={{display:'block'}}>System-authorized and scheduled: {runLog[0].details?.publication_scheduled ?? 'Not reported'} · Handoffs held: {runLog[0].details?.publication_held ?? 'Not reported'} · Awaiting publication readiness: {runLog[0].details?.publication_awaiting_readiness ?? 'Not reported'}</small>}
          </div>
        </div>
        <div role="status" aria-live="polite" style={{padding:11,borderRadius:9,background:'#eef2ff',fontSize:12,color:'#3730a3'}}>
          <strong>Important:</strong> Enabled settings do not prove that Supabase Cron is registered or healthy. Verify the RSS and editorial schedules and their execution history in the production verification SQL. AI-assisted source reports are not independently verified. Automatic mode can schedule eligible, attributed reports through the protected publication handoff. The due-time scheduler alone makes it public.
        </div>
        <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
          <span style={{fontSize:12,color:'#475569'}}>Current queue page: {queue.length} loaded · {queuePipeline.awaitingDraft} need drafts · {queuePipeline.awaitingReview} need review · {queuePipeline.approvedUnconverted} approved for conversion.</span>
        </div>
      </section>
      <section aria-label="Local Qwen batch editorial workbench" style={{padding:16,border:'1px solid #cbd5e1',borderRadius:12,marginBottom:20,display:'grid',gap:10,background:'#f8fafc'}}>
        <h4 style={{margin:0}}>Local Qwen workbench — optional browser-based batch</h4>
        <small>This optional workstation tool processes up to five stories sequentially using your local Qwen setup. It requires this browser and computer to remain available. It is separate from the primary Supabase cloud worker shown above. Drafts stay pending; no approval or publication.</small>
        <label><input type="checkbox" checked={batchPolish} disabled={autoBatch.running} onChange={e => setBatchPolish(e.target.checked)}/> Optional final Qwen polish</label>
        <label><input type="checkbox" checked={priorityBatch} disabled={autoBatch.running} onChange={e => setPriorityBatch(e.target.checked)}/> Prioritize recent stories with matching coverage (after research-ready stories)</label>
        {autoBatch.running && <small role="status">Batch running: other News Centre actions are temporarily locked. Use Stop after current story if needed.</small>}
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          <button type="button" className="admin-button admin-primary" disabled={queueEditing || fetching || saving || queueLoading} onClick={() => startEditorialBatch(false)}>Research, write and save up to 5 pending drafts on this page</button>
          {!autoBatch.running && hasResumableEditorialBatch(autoBatch) && <button type="button" className="admin-button admin-light" disabled={queueEditing || fetching || saving || queueLoading} onClick={() => startEditorialBatch(true)}>Resume unfinished batch</button>}
          {autoBatch.running && <button type="button" className="admin-button admin-light" onClick={() => {batchStop.current=true;setAutoBatch(prev=>({...prev,message:'Stop requested; finishing current story.'}))}}>Stop after current story</button>}
          {!autoBatch.running && autoBatch.rows.length > 0 && <button type="button" className="admin-button admin-light" onClick={() => { if (window.confirm('Clear saved batch progress from this browser? This does not delete or change any newsroom stories or drafts.')) setAutoBatch({running:false,rows:[],message:'Batch progress cleared from this browser.'}) }}>Clear batch history</button>}
        </div>
        {manualEditorId && <small>An editor is open. Finish processing, save or copy any unsaved work, then refresh the dashboard before starting a batch.</small>}
        <div role="status" aria-live="polite">{autoBatch.message}</div>
        {autoBatch.rows.length > 0 && <div style={{fontSize:13}}><strong>{autoBatch.rows.filter(r=>r.status==='Saved').length} saved · {autoBatch.rows.filter(r=>r.status==='Held').length} held · {autoBatch.rows.filter(r=>r.status==='Failed').length} failed · {autoBatch.rows.filter(r=>['Interrupted','Queued'].includes(r.status)).length} unfinished · {autoBatch.rows.reduce((total,row)=>total+(Number(row.retries)||0),0)} retries</strong>{autoBatch.rows.map(row=><p key={row.id} style={{overflowWrap:'anywhere'}}><strong>{row.status}</strong> — {row.title}{row.retries ? ` · ${row.retries} retry attempt(s)` : ''}{row.detail ? ' · '+row.detail : ''}</p>)}</div>}
      </section>
      <div inert={autoBatch.running ? true : undefined}>
      <div className="admin-panel-heading"><div>
        <h3>The Prime Media · News Centre</h3>
        <p>Fetch news, research permitted source information, write with Qwen, and save drafts for review.</p>
      </div></div>
      <div role="status" aria-live="polite" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, margin: '12px 0 16px', padding: '10px 13px', border: '1px solid #cbd5e1', borderRadius: 10, background: '#f8fafc', fontSize: 12, color: '#334155' }}>
        <span><strong>Operations feed:</strong> {operationsRefreshMode === 'realtime' ? 'Realtime connected · 30-second fallback active' : operationsRefreshMode === 'polling' ? 'Automatic refresh every 30 seconds' : 'Connecting…'}</span>
        <span>Last dashboard refresh: {operationsUpdatedAt ? new Date(operationsUpdatedAt).toLocaleTimeString() : 'Waiting for first refresh'}</span>
      </div>
      <p style={{ fontSize: 13, color: '#475569' }}>Fetch authorized RSS excerpts into a private queue, prepare original editorial reporting and approve its conversion into an unpublished website draft. Manual publishing and scheduling are managed in Editorial Review. AI preparation is private. Human-approved mode requires editorial authorization; automatic mode requires independent system validation and authorization. The preparation worker does not perform that final authorization. Saving an interval does not create its Supabase cron job.</p>
      <div style={{ marginTop: 18, padding: 16, border: '1px solid #cbd5e1', borderRadius: 12, background: '#f8fafc' }}>
        <PrimeProductionStages disabled={queueEditing} onChooseStage={stage => {
          setQueueStatusFilter(stage); goToWorkspace('inbox')
        }} />
        <nav id="prime-workspace-tabs" aria-label="Newsroom workspace views" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 18 }}>
          {workspaceTabs.map(([key, label, count]) => (
            <button key={key} type="button" aria-current={workspaceTab === key ? 'page' : undefined}
              disabled={queueEditing && key !== workspaceTab} onClick={() => goToWorkspace(key)}
              style={{ padding: '10px 14px', borderRadius: 10, border: `1px solid ${workspaceTab === key ? '#4f46e5' : '#cbd5e1'}`,
                background: workspaceTab === key ? '#4f46e5' : '#fff', color: workspaceTab === key ? '#fff' : '#1e293b',
                fontWeight: 700, cursor: 'pointer' }}>
              {label}{count !== null ? ` · ${count}` : ''}
            </button>
          ))}
        </nav>
        <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: '#eff6ff', fontSize: 13 }}>
          <strong>{workspaceTab === 'inbox' ? 'Inbox' : workspaceTab === 'bot' ? 'Qwen Editor' : 'Sources'}</strong>
          {' · '}{workspaceTab === 'inbox' ? 'Fetch and triage stories. Filter the queue and open an editor.' :
            workspaceTab === 'bot' ? 'Open a story to write, polish, and save with Qwen.' :
            'Manage approved sources and automation settings safely.'}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
          <button type="button" className="admin-button admin-primary" onClick={() => {
            goToWorkspace('bot');
            if (nextDraftItem) openPendingEditor(nextDraftItem)
          }} disabled={!nextDraftItem || queueEditing || queueLoading}>
            {nextDraftItem ? 'Open next story editor' : 'No undrafted stories on this page'}
          </button>
          <button type="button" className="admin-button admin-light" disabled={queueEditing} onClick={() => { setQueueStatusFilter('needs_review'); goToWorkspace('inbox') }}>
            Review prepared drafts
          </button>
        </div>
        <p style={{ fontSize: 12, color: '#475569', margin: '10px 0 0' }}>Page filters cover the database; local duplicate and priority analysis covers only the loaded page.</p>
      </div>
      {message && <p role="status" style={{ padding: 12, background: '#f1f5f9', borderRadius: 8, overflowWrap: 'anywhere' }}>{message}</p>}
      {workspaceTab === 'settings' && <button type="button" className="admin-button admin-light" disabled={loading || saving} onClick={reload}>↻ Refresh news sources</button>}
      {loading ? (workspaceTab === 'settings' && <p role="status">Loading news source settings…</p>) : <>
        {workspaceTab === 'settings' && settings && <form id="prime-news-control" onSubmit={saveSettings} style={{ display: 'grid', gap: 12, marginTop: 18, maxWidth: 640 }}>
          <h4 style={{ marginBottom: 0 }}>Newsroom automation controls</h4>
          <p style={{ margin: 0, fontSize: 13, color: '#475569' }}>
            Select how The Prime Media prepares eligible stories. AI preparation is separately opt-in. Choose automated authorization or human approval. These settings do not themselves publish articles.
          </p>
          <fieldset style={{ border: '1px solid #cbd5e1', padding: 12, borderRadius: 8, margin: 0 }}>
            <legend style={{ fontWeight: 650, padding: '0 5px' }}>Publishing mode</legend>
            <label style={{ display: 'flex', gap: 9, alignItems: 'flex-start', marginBottom: 12 }}>
              <input
                type="radio"
                name="prime-publishing-mode"
                value="automatic"
                checked={(settings.publishing_mode || 'manual') === 'automatic'}
                disabled={saving}
                onChange={() => setSettings(previous => ({ ...previous, publishing_mode: 'automatic' }))}
              />
              <span><strong>Fully automated publishing mode</strong><br />
                <small>Prepare eligible complete articles using permitted full text or sufficient independently sourced research. Short RSS briefings are not automatically publishable. Source permissions, minimum article length, required media and content integrity must pass before system authorization. The separate due-publication service must also be active.</small>
              </span>
            </label>
            <label style={{ display: 'flex', gap: 9, alignItems: 'flex-start' }}>
              <input
                type="radio"
                name="prime-publishing-mode"
                value="manual"
                checked={settings.publishing_mode === 'manual'}
                disabled={saving}
                onChange={() => setSettings(previous => ({ ...previous, publishing_mode: 'manual' }))}
              />
              <span><strong>Human approval mode</strong><br />
                <small>Automation prepares private drafts for editing. Only a human editor can approve and publish. A manually scheduled publication is a separate explicit action.</small>
              </span>
            </label>
          </fieldset>
          <fieldset style={{ border: '1px solid #cbd5e1', padding: 12, borderRadius: 8, margin: 0 }}>
            <legend style={{ fontWeight: 650 }}>Publication identity</legend>
            <label style={{ display: 'grid', gap: 5 }}>Automated publisher display name
              <input style={fieldStyle} type="text" maxLength={100} required
                disabled={saving || !settings.automated_publisher_available}
                value={settings.automated_publisher_name}
                onChange={e => setSettings(previous => ({ ...previous, automated_publisher_name: e.target.value }))} />
            </label>
            <small style={{ display: 'block', marginTop: 8 }}>Preview: Published by {settings.automated_publisher_name.trim() || 'Prime Media Editorial Desk'}</small>
            <small>This is a public byline for newly system-authorized articles, not a login, staff member or audit actor. Human-approved article authors remain unchanged.</small>
            {!settings.automated_publisher_available && <p role="alert">Deploy the publication identity migration to enable this setting.</p>}
          </fieldset>
          <p role="status" style={{ margin: 0, padding: 11, borderRadius: 8, background: '#fff7ed', color: '#9a3412', fontSize: 13 }}>
            RSS collection and scheduled AI preparation use separate server-side schedules. AI preparation is off until explicitly enabled here and deployed in Supabase. The preparation worker creates private drafts; a separate authorization and publication workflow is required.
          </p>
          <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: 12, background: '#f8fafc' }}>
            <strong style={{ display: 'block', marginBottom: 6 }}>Production routes</strong>
            <ol style={{ fontSize: 13, margin: '0 0 0 18px', padding: 0, lineHeight: 1.8 }}>
              <li><strong>Manual:</strong> collect → research → private draft → human edits and verification → unpublished website draft → approve and click Publish Now.</li>
              <li><strong>Assisted:</strong> generate an unverified briefing → independently edit and fact-check → same approval route.</li>
              <li><strong>Scheduled publication:</strong> approved website articles need a separately configured and verified server-side scheduler; its live status is not established by this source package.</li>
              <li><strong>Scheduled AI preparation:</strong> when explicitly enabled and configured, the server creates private briefings or eligible article drafts. In human approval mode an editor approves the article. Automatic mode schedules eligible attributed source reports without independent verification; the due-time scheduler publishes them.</li>
            </ol>
          </div>
          <label style={{ display: 'grid', gap: 5 }}>Scheduled RSS fetch interval (minutes)
            <input style={fieldStyle} type="number" min="15" max="1440" required disabled={saving}
              value={settings.fetch_interval_minutes}
              onChange={e => setSettings(prev => ({ ...prev, fetch_interval_minutes: e.target.value }))} />
          </label>
          <fieldset style={{ border: '1px solid #cbd5e1', padding: 12, borderRadius: 8, margin: 0 }}>
            <legend style={{ fontWeight: 650, padding: '0 5px' }}>Scheduled AI editorial preparation</legend>
            <label style={{ display: 'flex', gap: 9, alignItems: 'center', marginBottom: 10 }}>
              <input type="checkbox" checked={Boolean(settings.editorial_auto_enabled)} disabled={saving || fetching}
                onChange={e => setSettings(previous => ({ ...previous, editorial_auto_enabled: e.target.checked }))} />
              Enable scheduled AI editorial preparation
            </label>
            <label style={{ display: 'grid', gap: 5 }}>AI preparation interval (minutes)
              <input style={fieldStyle} type="number" min="2" max="1440" required disabled={saving}
                value={settings.editorial_interval_minutes || 60}
                onChange={e => setSettings(previous => ({ ...previous, editorial_interval_minutes: e.target.value }))} />
            </label>
            <p style={{ margin: '9px 0 0', fontSize: 13, color: '#475569' }}>
              Last AI preparation run: {settings.last_editorial_run_at ? new Date(settings.last_editorial_run_at).toLocaleString() : 'No completed run recorded.'}
              {' · '}Status: {settings.last_editorial_run_status || 'Not run'}
            </p>
            <p style={{ margin: '8px 0 0', fontSize: 12, color: '#9a3412' }}>
              Requires the scheduled editorial SQL migration, deployed worker, and Supabase cron job. The preparation worker produces private drafts. Human approval remains mandatory in human approval mode only.
            </p>
            <details style={{ marginTop: 10 }}>
              <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Recent AI preparation runs ({runLog.length})</summary>
              <div style={{ overflowX: 'auto', marginTop: 8 }}>
                {runLogError ? (
                  <p style={{ margin: 0, fontSize: 12, color: '#9a3412' }}>
                    Execution log unavailable: {runLogError} Apply migration 20261127000600 if it has not been run.
                  </p>
                ) : runLog.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 12, color: '#475569' }}>No runs have been logged yet.</p>
                ) : (
                  <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ textAlign: 'left', color: '#475569' }}>
                        <th style={{ padding: '4px 6px' }}>When</th>
                        <th style={{ padding: '4px 6px' }}>Status</th>
                        <th style={{ padding: '4px 6px' }}>Drafted</th>
                        <th style={{ padding: '4px 6px' }}>Held</th>
                        <th style={{ padding: '4px 6px' }}>Errors</th>
                      </tr>
                    </thead>
                    <tbody>
                      {runLog.map(run => (
                        <tr key={run.id} style={{ borderTop: '1px solid #e2e8f0' }} title={Array.isArray(run.details?.errors) ? run.details.errors.join('\n') : ''}>
                          <td style={{ padding: '4px 6px' }}>{new Date(run.created_at).toLocaleString()}</td>
                          <td style={{ padding: '4px 6px' }}>{run.status}</td>
                          <td style={{ padding: '4px 6px' }}>{run.drafted}/{run.attempted}</td>
                          <td style={{ padding: '4px 6px' }}>{run.held}</td>
                          <td style={{ padding: '4px 6px' }}>{run.error_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                <button type="button" className="admin-button" style={{ marginTop: 8 }} onClick={loadRunLog}>Refresh log</button>
              </div>
            </details>
          </fieldset>
          <p style={{ margin: 0, fontSize: 13, color: '#475569' }}>
            Last scheduled RSS run: {settings.last_scheduled_fetch_at
              ? new Date(settings.last_scheduled_fetch_at).toLocaleString()
              : 'No scheduled run has been recorded yet.'}
          </p>
          <label style={{ display: 'flex', gap: 9, alignItems: 'center' }}>
            <input type="checkbox" checked={Boolean(settings.automation_enabled)} disabled={saving || fetching}
              onChange={e => setSettings(prev => ({ ...prev, automation_enabled: e.target.checked }))} />
            Enable scheduled and administrator-triggered RSS fetching
          </label>
          <p style={{ margin: 0, fontSize: 13 }}>
            The RSS worker checks this interval once per minute and fetches only when due. The editorial worker has its own interval and lease. Neither worker approves or publishes articles.
          </p>
          <button type="submit" className="admin-button admin-primary" disabled={saving}>{saving ? 'Saving…' : 'Save automation preferences'}</button>
        </form>}
        {(workspaceTab === 'inbox' || workspaceTab === 'bot') && <section aria-label="News Centre quick actions" style={{ marginTop: 22, padding: 18, border: '1px solid #cbd5e1', borderRadius: 12, background: '#fff', display: 'grid', gap: 12 }}>
          <h4 style={{ margin: 0 }}>News Centre · Start here</h4>
          <p style={{ margin: 0, fontSize: 13, color: '#475569' }}>1. Fetch approved RSS stories. 2. Research permitted article text. 3. Open a story and write with Qwen. 4. Save the draft and complete editing and publication in Editorial Review.</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button type="button" className="admin-button admin-primary" onClick={fetchNow}
              disabled={queueEditing || fetching || batchResearch.running || saving || !settings?.automation_enabled}>
              {fetching ? 'Fetching RSS…' : '1 · Fetch news'}
            </button>
            <button type="button" className="admin-button admin-light" onClick={researchNextFive}
              disabled={queueEditing || batchResearch.running || fetching || Boolean(articleResearchBusyId) || queueLoading}>
              {batchResearch.running ? `Researching ${batchResearch.completed}/${batchResearch.total}…` : '2 · Research up to 5 stories on this page'}
            </button>
            <button type="button" className="admin-button admin-light" disabled={queueEditing} onClick={() => { setQueueStatusFilter('needs_draft'); goToWorkspace('bot') }}>
              3 · Open Qwen story editor
            </button>
            <button type="button" className="admin-button admin-light" onClick={loadQueue} disabled={queueEditing || queueLoading || batchResearch.running}>
              Refresh inbox
            </button>
          </div>
          <div role="status" aria-live="polite" style={{ fontSize: 13, background: '#f8fafc', padding: 12, borderRadius: 8 }}>
            <strong>Research status: </strong>{batchResearch.detail || 'No research batch has run in this session. Select a story and use Fetch article + web research, or choose Research next 5 stories.'}
            {batchResearch.total > 0 && <span> · {batchResearch.ready} ready · {batchResearch.held} held</span>}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px,1fr))', gap: 8, fontSize: 13 }}>
            <div><strong>{queue.length}</strong><br/>Stories on current page</div>
            <div><strong>{queue.filter(item => Boolean(sourceReports[item.id]?.cleaned) || (item.full_text_permission === 'approved' && Boolean(item.source_full_text))).length}</strong><br/>Research ready in this session</div>
            <div><strong>{queuePipeline.awaitingReview}</strong><br/>Pending review on this page</div>
          </div>
          <small style={{ color: '#475569' }}>The server checks permission independently for every story. Research may fail on restricted pages. Text remains private in the current browser session; Browser-based research and local Ollama/Qwen sessions require your computer and dashboard to remain open. The Supabase cloud worker can prepare private drafts without this browser. Local Qwen jobs still need a connected registered laptop. Eligible attributed reports can reach system authorization in automatic mode; the due-time scheduler publishes them.</small>
        </section>}
        {workspaceTab === 'bot' && <>
        <div id="prime-local-ai-connection" style={{ marginTop: 24, padding: 18, border: '1px solid #93c5fd', borderRadius: 12, background: '#eff6ff', display: 'grid', gap: 10 }}>
          <h4 style={{ margin: 0 }}>Local AI — Ollama connection</h4>
          <p style={{ margin: 0, fontSize: 13 }}>This checks the AI model installed on your computer. It does not create, overwrite, approve or publish any article.</p>
          <div>
            <button type="button" className="admin-button admin-primary" onClick={checkWorkbenchLocalAi} disabled={localAiChecking}>
              {localAiChecking ? 'Checking local AI…' : 'Check local AI models'}
            </button>
          </div>
          <p role="status" style={{ margin: 0, fontSize: 13 }}>{localAiMessage}</p>
          {localAiModels.length > 0 && <div style={{ display: 'grid', gap: 5, fontSize: 13 }}>
            <strong>Installed models</strong>
            {localAiModels.map(name => <span key={name} style={{ overflowWrap: 'anywhere' }}>✓ {name}</span>)}
            <small>Next: open a pending article using Write Manual Draft (Free), then use the model selector in Prime Bot — Automated Editorial Stages. Saving or publishing remains a separate controlled action.</small>
          </div>}
        </div>
          <Suspense fallback={lazyPanelFallback('distributed worker controls')}>
            <LocalAIWorkerManager />
          </Suspense>
        </>}
        {(workspaceTab === 'inbox' || workspaceTab === 'bot') && <div id="prime-news-queue" style={{ marginTop: 26, padding: 18, border: '1px solid #cbd5e1', borderRadius: 12, display: 'grid', gap: 12 }}>
          <h4 style={{ margin: 0 }}>Incoming news & editorial reviews</h4>
          <p style={{ margin: 0, color: '#475569', fontSize: 13 }}>
            Search and filter the full queue, 20 stories per page. Use Create Website Draft for an approved briefing; this action creates an unpublished article, not a publication.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              Show
              <select
                aria-label="Filter editorial queue"
                style={{ ...fieldStyle, width: 'auto', minWidth: 165 }}
                value={queueStatusFilter}
                disabled={queueEditing}
                onChange={event => setQueueStatusFilter(event.target.value)}
              >
                {QUEUE_STAGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <input type="search" aria-label="Search imported news" placeholder="Find headline, publisher or source URL"
              value={queueSearch} disabled={queueEditing} onChange={event => setQueueSearch(event.target.value)}
              style={{ ...fieldStyle, flex: '1 1 230px', maxWidth: 390 }} />
            <input type="search" aria-label="Search location mentions" placeholder="Location e.g. Meru, Kenya"
              value={queueLocation} disabled={queueEditing} onChange={event => setQueueLocation(event.target.value)}
              style={{ ...fieldStyle, flex: '1 1 180px', maxWidth: 300 }} />
            <button type="button" className="admin-button admin-light" disabled={queueEditing || queueLoading || fetching || Boolean(reviewBusyId) || Boolean(convertingId)} onClick={loadQueue}>
              {queueLoading ? 'Loading…' : '↻ Refresh queue'}
            </button>
          </div>
          <div className="prime-queue-pager">
            <span>{queueTotal == null ? 'Loading matching stories…' : `${queueTotal.toLocaleString()} matching stories · Page ${queuePage + 1} of ${Math.max(1, Math.ceil(queueTotal / QUEUE_PAGE_SIZE))}`}</span>
            <div><button type="button" className="admin-button admin-light" disabled={queuePage === 0 || queueLoading || queueEditing} onClick={() => setQueuePage(page => Math.max(0, page - 1))}>Previous</button>
            <button type="button" className="admin-button admin-light" disabled={queueTotal == null || (queuePage + 1) * QUEUE_PAGE_SIZE >= queueTotal || queueLoading || queueEditing} onClick={() => setQueuePage(page => page + 1)}>Next</button></div>
          </div>
          {queueEditing && <small>Finish or close the open editor, review or photo panel before switching queues. Background queue updates are paused during editing.</small>}
          <small>Location search matches explicit headline and excerpt text. The desk suggestion is not a verified event location.</small>
          <section aria-label="Story intelligence"  style={{padding:14,border:'1px solid #cbd5e1',borderRadius:10,display:'grid',gap:10}}>
            <strong>Phase 18B · Advanced duplicate detection & related-story groups</strong>
            <small>Local analysis across the current page of stories. Matching uses canonical URLs, headline overlap, excerpt similarity, shared named terms, numeric anchors and available timestamps. These are review signals, not proof of duplication, independent verification or actual popularity. Nothing is deleted, merged or automatically approved.</small>
            <div style={{display:'flex',flexWrap:'wrap',gap:10,alignItems:'center'}}>
              <span>Possible duplicate pairs: <strong>{intelligenceSummary.possibleDuplicatePairs}</strong></span>
              <span>Related-story groups: <strong>{intelligenceSummary.relatedGroups}</strong></span>
              <span>Stories in groups: <strong>{intelligenceSummary.storiesInGroups}</strong></span>
              <span>Elevated/high priority: <strong>{[...intelligence.values()].filter(m=>m.priority>=30).length}</strong></span>
              <span>Needs category review: <strong>{[...intelligence.values()].filter(m=>m.confidence==='Review').length}</strong></span>
            </div>
            <div style={{display:'flex',flexWrap:'wrap',gap:12,alignItems:'center'}}>
              <label>Suggested category <select value={intelligenceCategory} onChange={e=>setIntelligenceCategory(e.target.value)} style={{...fieldStyle,width:'auto'}}><option value="all">All categories</option>{[...ARTICLE_CATEGORIES,'Unclassified'].map(c=><option key={c} value={c}>{c}</option>)}</select></label>
              <label>Sort <select value={intelligenceSort} onChange={e=>setIntelligenceSort(e.target.value)} style={{...fieldStyle,width:'auto'}}><option value="latest">Latest fetched</option><option value="priority">Suggested priority</option><option value="duplicates">Most duplicate candidates</option></select></label>
              <label><input type="checkbox" checked={relatedOnly} onChange={e=>setRelatedOnly(e.target.checked)}/> Possible matches / groups only</label>
              <button type="button" className="admin-button admin-light" onClick={()=>{setIntelligenceCategory('all');setIntelligenceSort('latest');setRelatedOnly(false)}}>Reset intelligence filters</button>
            </div>
          </section>
          <section aria-label="Phase 18C research relevance and factual consistency screening" style={{padding:14,border:'1px solid #cbd5e1',borderRadius:10,display:'grid',gap:8}}>
            <strong>Phase 18C · Research relevance & factual consistency screening</strong>
            <small>Deterministic local screening of the research/reference text currently available for each story. It checks headline relevance, source-link/domain indicators and whether names, dates or figures from the headline/excerpt appear in the supplied text. It does not verify truth, certify publishers or resolve semantic contradictions.</small>
            <div style={{display:'flex',flexWrap:'wrap',gap:12,alignItems:'center'}}>
              <span>Stories screened this session: <strong>{integritySummary.screened}</strong></span>
              <span>Needs manual review: <strong>{integritySummary.needsReview}</strong></span>
              <span>Insufficient material: <strong>{integritySummary.insufficient}</strong></span>
            </div>
            <small>Use “Run research screen” on an individual story below. Results remain in this browser session and are not written to Supabase. Refreshing the queue clears these temporary reports.</small>
          </section>
          {reviewFeedback?.type === 'success' && (
            <p role="status" style={{ margin: 0, padding: 10, borderRadius: 8, background: '#f1f5f9' }}>
              {reviewFeedback.text}
            </p>
          )}
          {queueLoading && <p role="status">Loading matching stories…</p>}
          {queueError && <p role="alert" style={{ color: '#991b1b' }}>{queueError}</p>}
          {!queueLoading && queue.length === 0 && !queueError && <p>No stories match the selected database filters.</p>}
          {!queueLoading && queue.length > 0 && visibleQueue.length === 0 && !queueError && <p>No items match your status filter and search. Clear the search or choose All.</p>}
          {(!queueLoading || queueEditing ? visibleQueue : []).map(item => {
            const meta = intelligence.get(item.id)
            const coverage = coverageDesk(item)
            const attached = queueMedia[item.selected_media_id]
            const photoUrl = attached?.rights_status === 'verified' && attached?.object_path
              ? supabase.storage.from(BUCKET).getPublicUrl(attached.object_path).data.publicUrl : ''
            const hasDraft = typeof item.rewritten_draft === 'string' && item.rewritten_draft.trim().length > 0
            const isPending = item.review_status === 'pending'
            const isPreparing = preparingId === item.id
            const canPrepare = isPending && !hasDraft && item.rewritten_draft == null
            const isExpanded = expandedDraftId === item.id
            const feedback = draftFeedback?.id === item.id ? draftFeedback : null
            const reviewMessage = reviewFeedback?.id === item.id ? reviewFeedback : null
            const isReviewOpen = openReviewId === item.id
            const isReviewSaving = reviewBusyId === item.id
            const form = reviewForms[item.id] || {}
            const isConverting = convertingId === item.id
            const convertMessage = conversionFeedback?.id === item.id ? conversionFeedback : null
            const hasWebsiteArticle = Boolean(item.published_article_id)
            const hasFullText = typeof item.source_full_text === 'string' && item.source_full_text.trim().length > 0
            const availableImages = safeImageCandidates(item.source_images)
            const canReuseText = approvedReuse(item.full_text_permission)
            const canReuseImages = approvedReuse(item.image_permission)


            return (
              <article key={item.id} style={{ padding: 16, border: '1px solid #e2e8f0', borderRadius: 10, display: 'grid', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <strong>{item.title}</strong>
                  <span style={{ fontSize: 12, fontWeight: 700 }}>{storyStage(item)}</span>
                </div>
                <div className="prime-queue-badges"><span>{coverage.desk}</span>{coverage.mentions.length > 0 && <span>{coverage.mentions.join(' · ')}</span>}</div>
                <div className="prime-queue-photo">
                  {photoUrl && <img src={photoUrl} loading="lazy" alt={attached.alt_text || 'Selected newsroom photograph'} />}
                  <div><strong>{photoUrl ? 'Registered photograph · rights marked verified' : item.selected_media_id ? 'Photograph selected · check rights and storage' : 'No photograph selected'}</strong>
                    {photoUrl && attached.credit && <small>{attached.credit}{attached.licence ? ' · ' + attached.licence : ''}</small>}
                  </div>
                </div>
                <p style={{ fontSize: 12, color: '#475569', margin: 0 }}>
                  {item.source_name} · Retrieved {item.fetched_at ? new Date(item.fetched_at).toLocaleString() : 'unknown'}
                </p>
                {meta && <div style={{display:'grid',gap:5,padding:9,border:'1px solid #e2e8f0',borderRadius:8,fontSize:12}}>
                  <span><strong>Suggested category:</strong> {meta.category} ({meta.confidence}) · <strong>Priority:</strong> {meta.priorityLabel} ({meta.priority}/70)</span>
                  <span>{meta.reason}</span>
                  {meta.signals.length>0 && <span>Keywords: {meta.signals.join(', ')}</span>}
                  {meta.group && <details>
                    <summary>Match group · {meta.group.size} stories · {meta.group.duplicatePairCount} possible duplicate pair(s)</summary>
                    <p style={{margin:'8px 0',fontSize:12}}>{meta.group.chronology}</p>
                    <ul style={{margin:'6px 0',paddingLeft:20,display:'grid',gap:8}}>
                      {meta.group.members.filter(member=>member.id!==item.id).map(member=>{
                        const match=meta.related.find(candidate=>candidate.id===member.id)
                        const safeUrl=/^https:\/\//i.test(member.originalUrl||'') ? member.originalUrl : ''
                        return <li key={member.id}>
                          <strong>{match?.kind || 'Related group member'}</strong> · {member.title}
                          <div style={{fontSize:12,color:'#475569'}}>{member.sourceName || 'Unknown publisher'} · {match?.confidence || 'Manual review'} · {Math.round((match?.score || 0)*100)}% similarity signal</div>
                          {match?.reasons?.length>0 && <div style={{fontSize:12}}>{match.reasons.join(' ')}</div>}
                          {member.sourcePublishedAt && Number.isFinite(Date.parse(member.sourcePublishedAt)) && <div style={{fontSize:12}}>Recorded timestamp: {new Date(member.sourcePublishedAt).toLocaleString()}</div>}
                          {safeUrl && <a href={safeUrl} target="_blank" rel="noopener noreferrer">Open comparison source</a>}
                        </li>
                      })}
                    </ul>
                  </details>}
                </div>}
                {(() => {
                  const evidence = getResearchEvidence(item, researchGate, sourcePaste)
                  const report = integrityReports[item.id]
                  const stale = Boolean(report && report.fingerprint !== fingerprintResearchText(evidence.text))
                  const evidenceWordCount = evidence.text.trim() ? evidence.text.trim().split(/\s+/).filter(Boolean).length : 0
                  return (
                    <section aria-label={`Phase 18C research screen for ${item.title || 'story'}`} style={{display:'grid',gap:7,padding:11,border:'1px solid #cbd5e1',borderRadius:9,background:'#fbfdff'}}>
                      <div style={{display:'flex',gap:10,flexWrap:'wrap',alignItems:'center',justifyContent:'space-between'}}>
                        <strong>Phase 18C · Research relevance & factual consistency</strong>
                        <button type="button" className="admin-button admin-light" onClick={() => runResearchIntegrityCheck(item)} disabled={!evidence.text.trim()}>
                          Run research screen
                        </button>
                      </div>
                      <small>Available material: {evidence.origin} · {evidenceWordCount} words. This is a review aid, not a fact-check.</small>
                      {!evidence.text.trim() && <small>No research text is available. Open the Qwen editor and fetch authorized research first.</small>}
                      {stale && <p role="status" style={{margin:0,color:'#92400e',fontSize:12}}>The supplied text changed after this report. Run the screen again to refresh the findings.</p>}
                      {report && !stale && (
                        <div style={{display:'grid',gap:6,fontSize:12}}>
                          <div><strong>Relevance signal:</strong> {report.relevanceScore}/100 · {report.relevanceBand}</div>
                          <div><strong>Consistency screen:</strong> {report.consistencyLabel}</div>
                          <div><strong>Evidence links:</strong> {report.urls.length} · <strong>Distinct domains:</strong> {report.distinctDomains.length} · <strong>Additional domains:</strong> {report.additionalDomains.length}</div>
                          <div><strong>Manual review:</strong> {report.reviewRequired ? 'Recommended — screening warnings found' : 'No local warning detected; editorial verification still required'}</div>
                          {report.issues.length > 0 && <ul style={{margin:'2px 0',paddingLeft:20}}>{report.issues.map((issue,index)=><li key={index}>{issue}</li>)}</ul>}
                          {report.anchorChecks.length > 0 && <details>
                            <summary style={{cursor:'pointer',fontWeight:600}}>Review headline/excerpt anchors ({report.anchorChecks.length})</summary>
                            <ul style={{margin:'6px 0',paddingLeft:20,display:'grid',gap:4}}>
                              {report.anchorChecks.map((check,index)=><li key={`${check.type}-${check.value}-${index}`}><strong>{check.type}:</strong> {check.value} — {check.status}</li>)}
                            </ul>
                          </details>}
                          {report.candidateClaims.length > 0 && <details>
                            <summary style={{cursor:'pointer',fontWeight:600}}>Claims requiring manual verification ({report.candidateClaims.length})</summary>
                            <ul style={{margin:'6px 0',paddingLeft:20,display:'grid',gap:5}}>
                              {report.candidateClaims.map((claim,index)=><li key={index}>{claim}</li>)}
                            </ul>
                          </details>}
                          <details>
                            <summary style={{cursor:'pointer',fontWeight:600}}>Screening limitations</summary>
                            <ul style={{margin:'6px 0',paddingLeft:20}}>{report.limitations.map((limitation,index)=><li key={index}>{limitation}</li>)}</ul>
                          </details>
                        </div>
                      )}
                    </section>
                  )
                })()}
                {item.source_excerpt && <p style={{ fontSize: 13, whiteSpace: 'pre-wrap', margin: 0 }}>{item.source_excerpt}</p>}
                <div>
                  <a href={item.original_url} target="_blank" rel="noopener noreferrer">Read original source</a>
                </div>
                <details style={{ padding: 12, border: '1px solid #cbd5e1', borderRadius: 8, background: '#f8fafc' }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Imported source material & image candidates</summary>
                  <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
                    <small>For editorial research only. Reuse permissions must be independently confirmed; source metadata alone is not proof of licensing.</small>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 12 }}>
                      <span>Full-text metadata: <strong>{canReuseText ? 'Approved in record' : 'Not approved in record'}</strong></span>
                      <span>Image metadata: <strong>{canReuseImages ? 'Approved in record' : 'Not approved in record'}</strong></span>
                    </div>
                    {hasFullText ? (
                      <div>
                        <strong style={{ fontSize: 13 }}>Available source body</strong>
                        <p style={{ maxHeight: 320, overflowY: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 13 }}>{item.source_full_text}</p>
                        <small>Do not publish copied source material without the necessary rights. Write and verify an original article in the editor.</small>
                      </div>
                    ) : (
                      <p style={{ margin: 0, fontSize: 13 }}>No full article text stored for this item. Continue with the headline, excerpt and original source for research.</p>
                    )}
                    {availableImages.length ? (
                      <div style={{ display: 'grid', gap: 9 }}>
                        <strong style={{ fontSize: 13 }}>Image candidates ({availableImages.length})</strong>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                          {availableImages.map((url, index) => (
                            <div key={`${url}-${index}`} style={{ width: 180, display: 'grid', gap: 5 }}>
                              <img src={url} alt={`Candidate image ${index + 1} from source feed`} loading="lazy" referrerPolicy="no-referrer" style={{ width: '100%', maxHeight: 125, objectFit: 'contain', background: '#e2e8f0' }} />
                              <a href={url} target="_blank" rel="noopener noreferrer" style={{ overflowWrap: 'anywhere', fontSize: 12 }}>Inspect original image</a>
                            </div>
                          ))}
                        </div>
                        <small>Images are research candidates, not automatically attached or licensed for reuse.</small>
                      </div>
                    ) : (
                      <p style={{ margin: 0, fontSize: 13 }}>No image candidates stored for this item. Use the licensed-image research tool in Manual Draft.</p>
                    )}
                  </div>
                </details>

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                  {isPending && (
                    <button type="button" className="admin-button admin-primary"
                      disabled={Boolean(manualSavingId) || Boolean(reviewBusyId) || Boolean(convertingId)}
                      onClick={() => openPendingEditor(item)}
                      title="Use local Qwen writing and polishing, not the retired Gemini provider">
                      Open Qwen Article Editor
                    </button>
                  )}
                  {isPending && !canReuseText && (
                    <small>RSS material may be brief. Use authorized article research below or add verified research notes; Qwen will not invent missing information.</small>
                  )}
                  {isPending && (
                    <button
                      type="button"
                      className="admin-button admin-light"
                      aria-expanded={isReviewOpen}
                      aria-controls={`editorial-review-${item.id}`}
                      disabled={Boolean(reviewBusyId) || Boolean(preparingId) || queueLoading}
                      onClick={() => {
                        setOpenReviewId(isReviewOpen ? null : item.id)
                        if (!isReviewOpen && hasDraft) setExpandedDraftId(item.id)
                        setReviewFeedback(null)
                      }}
                    >
                      {isReviewOpen ? 'Close readiness check' : 'Check Publication Readiness'}
                    </button>
                  )}
                  {!isPending && item.reviewed_at && <small>Reviewed {new Date(item.reviewed_at).toLocaleString()}</small>}
                  {hasWebsiteArticle && <span style={{ fontSize: 12, fontWeight: 700, color: '#166534' }}>Linked to website article</span>}
                </div>

                {botResults[item.id] && (
                  <div role="status" style={{ border: '1px solid #94a3b8', background: '#f8fafc', borderRadius: 10, padding: 12, display: 'grid', gap: 8 }}>
                    <strong>Prime News Bot — {botResults[item.id].status === 'researched' ? 'Research received' : botResults[item.id].status === 'fallback' ? 'Manual fallback' : 'Workpack'}</strong>
                    <p style={{ margin: 0, fontSize: 13 }}>{botResults[item.id].message}</p>
                    {botResults[item.id].pack && (
                      <details>
                        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>View research notes (not article content)</summary>
                        <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, maxHeight: 250, overflow: 'auto' }}>{botResults[item.id].pack}</pre>
                      </details>
                    )}
                    {botResults[item.id].research && (
                      <details>
                        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>View research response (unverified)</summary>
                        <pre style={{ fontSize: 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 320, overflowY: 'auto' }}>
                          {JSON.stringify(botResults[item.id].research, null, 2).slice(0, 20000)}
                        </pre>
                      </details>
                    )}
                    <small>Bot findings are notes, not independently verified reporting. The existing editor, image-research links and review workflow remain available.</small>
                  </div>
                )}
                {isPending && manualEditorId === item.id && (
                  <div style={{ display: 'grid', gap: 10, padding: 16, border: '1px solid #94a3b8', borderRadius: 10, background: '#f8fafc' }}>
                    <div style={{display:'flex',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}>
                      <strong>{hasDraft ? 'Revise saved editorial briefing' : 'Original article editor — no AI charges'}</strong>
                      <button type="button" className="admin-button admin-light" disabled={!!manualSavingId || !!botBusyId || !!articleResearchBusyId}
                        onClick={() => { setManualEditorId(null); setOpenPhotoToolsId(null) }}>Close editor (keep text in this session)</button>
                    </div>
                    <p style={{ margin: 0, fontSize: 13 }}>Write and verify original reporting. You can revise this pending draft without deleting it. Source attribution is retained on save; approval and publication remain separate.</p>
                    <PrimeSavedResearchDesk itemId={item.id} currentDraft={manualDrafts[item.id] || ""} disabled={Boolean(manualSavingId) || Boolean(articleResearchBusyId) || Boolean(botBusyId)}
                      onLoadDraft={body => setManualDrafts(previous => String(previous[item.id] || "").trim() ? previous : ({ ...previous, [item.id]: body }))} />
                    <div style={{ padding: 12, borderRadius: 8, background: '#fff', border: '1px solid #e2e8f0', fontSize: 13 }}>
                      <strong>Original source workspace</strong>

                      <p style={{ fontSize: 14 }}>
                        {item.source_name} · Private editorial reference
                      </p>

                      {availableImages.length > 0 ? (
                        <div style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))',
                          gap: 12
                        }}>
                          {availableImages.slice(0, 3).map((url, index) => (
                            <figure key={url} style={{ margin: 0 }}>
                              <img
                                src={url}
                                alt={`Original source photograph ${index + 1}`}
                                referrerPolicy="no-referrer"
                                style={{
                                  width: '100%',
                                  maxHeight: 300,
                                  objectFit: 'contain',
                                  borderRadius: 8
                                }}
                                onError={event => {
                                  event.currentTarget.hidden = true
                                }}
                              />
                              <a href={url}
                                target="_blank"
                                rel="noopener noreferrer">
                                Open source image
                              </a>
                            </figure>
                          ))}
                        </div>
                      ) : (
                        <p>No source photograph retrieved yet.</p>
                      )}

                      <details open>
                        <summary>Source article reference</summary>
                        <div style={{
                          whiteSpace: 'pre-wrap',
                          overflowWrap: 'anywhere',
                          maxHeight: 450,
                          overflowY: 'auto',
                          lineHeight: 1.8,
                          padding: 12
                        }}>
                          {sourceArticleRefs[item.id] ||
                            (item.full_text_permission === 'approved'
                              ? item.source_full_text : '') ||
                            item.source_excerpt ||
                            'Open the original publisher to read the source article.'}
                        </div>
                      </details>
                      <p><a href={item.original_url} target="_blank" rel="noopener noreferrer">Open original source</a> · <a href={`https://commons.wikimedia.org/w/index.php?search=${encodeURIComponent(newsPhotoQueries(item)[0] || 'news')}&title=Special:MediaSearch&type=image`} target="_blank" rel="noopener noreferrer">Search licensed image candidates</a></p>
                      <small>Image licensing and source claims must be checked before publishing. SEO fields are completed in Articles.</small>
                    </div>
                    <div style={{ display: 'grid', gap: 9, padding: 13, background: '#fff', border: '1px solid #a7b7c8', borderRadius: 9 }}>
                      <strong>Source Article Extraction — private research reference</strong>
                      <p style={{ margin: 0, fontSize: 13 }}>Fetch permitted original-source text where separately authorized. Otherwise Prime Bot compares approved RSS publishers and available free discovery leads, deduplicates publisher domains, and assembles a cited research pack. Fallback requires at least two distinct publisher domains and 300 evidence words. Qwen writes original reporting; it must not copy another publisher's article. You can also paste reference material you are entitled to use.</p>
                      <textarea
                        aria-label="Paste original source article for extraction"
                        rows={6}
                        style={fieldStyle}
                        placeholder="Authorized source text or independently sourced research pack appears here. You can also paste permitted reference material..."
                        value={sourcePaste[item.id] || ''}
                        onChange={e => {
                          setSourcePaste(previous => ({ ...previous, [item.id]: e.target.value }))
                          setSourceReports(previous => { const next = { ...previous }; delete next[item.id]; return next })
                        }}
                        disabled={Boolean(manualSavingId)}
                      />
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button type="button" className="admin-button admin-primary"
                          disabled={Boolean(articleResearchBusyId) || batchResearch.running || Boolean(manualSavingId)}
                          onClick={() => fetchPermittedSourceResearch(item)}>
                          {articleResearchBusyId === item.id ? 'Fetching authorized source…' : 'Fetch article + web research'}
                        </button>
                        <button type="button" className="admin-button admin-light" disabled={Boolean(manualSavingId)} onClick={() => analyzeSourceReference(item)}>Analyze available reference text</button>
                        <button type="button" className="admin-button admin-light" disabled={!sourceReports[item.id]?.cleaned} onClick={() => copyCleanSourceReference(item)}>Copy cleaned reference</button>
                      </div>
                      {articleResearchFeedback[item.id] && <p role="status" style={{ color: '#334155', margin: 0, fontSize: 13 }}>{articleResearchFeedback[item.id]}</p>}
                      {sourceReports[item.id] && (() => {
                        const report = sourceReports[item.id]
                        const latest = String(sourcePaste[item.id] || '').trim() || String(item.source_full_text || item.source_excerpt || '')
                        return <div style={{ display: 'grid', gap: 6, fontSize: 13 }}>
                          {report.original !== latest && <p role="status" style={{ color: '#92400e', margin: 0 }}>Source text changed since extraction. Re-run extraction.</p>}
                          <div><strong>{report.words} words</strong> · {report.paragraphs} paragraphs · {report.relatedLinesRemoved} related-story lines removed · {report.links.length} retained links</div>
                          {report.notices.map((notice, i) => <p key={i} style={{ margin: 0 }}>• {notice}</p>)}
                          {report.cleaned && <details open>
                            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Read the extracted main article (source reference only)</summary>
                            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 340, overflowY: 'auto', padding: 12, background: '#f8fafc', borderRadius: 8, fontFamily: 'Georgia, serif', lineHeight: 1.7 }}>{report.cleaned}</div>
                          </details>}
                        </div>
                      })()}
                      <small>Imported source text is held in memory for this browser session; it is not saved to Supabase by this tool. Use the separate editor below to write a new, fact-checked story. Publication rights and source attribution must still be verified.</small>
                    </div>
                    <div style={{ display: 'grid', gap: 9, padding: 13, background: '#eef6ff', border: '1px solid #93c5fd', borderRadius: 9 }}>
                      <strong>Prime News Bot — On-website Article Processor (no API key)</strong>
                      <p style={{ margin: 0, fontSize: 13 }}>
                        Analyze your editable draft, inspect its links and preview removal of tracking parameters and excess blank lines.
                        The bot does not rewrite facts or change the original source record. SEO is deferred.
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        <button type="button" className="admin-button admin-light"
                          disabled={Boolean(manualSavingId) || !(manualDrafts[item.id] || '').trim()}
                          onClick={() => analyzeWebsiteDraft(item)}>
                          Analyze draft & links
                        </button>
                        <button type="button" className="admin-button admin-light"
                          disabled={Boolean(manualSavingId) || !websiteBotReports[item.id]?.changed}
                          onClick={() => applyWebsiteDraftCleanup(item)}>
                          Apply reviewed cleanup
                        </button>
                        <button type="button" className="admin-button admin-light"
                          disabled={Boolean(manualSavingId) || !Object.prototype.hasOwnProperty.call(websiteBotUndo, item.id)}
                          onClick={() => undoWebsiteDraftCleanup(item)}>
                          Undo cleanup
                        </button>
                      </div>
                      {websiteBotReports[item.id] && (() => {
                        const report = websiteBotReports[item.id]
                        const outdated = report.original !== String(manualDrafts[item.id] || '')
                        return <div style={{ display: 'grid', gap: 6, fontSize: 13 }}>
                          <div>
                            <strong>{report.words} words</strong> · {report.paragraphCount} paragraphs · {report.links.length} links · {report.distinctDomains} domains
                            {' · '}{report.removedTrackingParameters} tracking parameters found
                          </div>
                          {outdated && <p role="status" style={{ margin: 0, color: '#92400e' }}>Article changed since this report. Run Analyze again before applying.</p>}
                          {report.sourceFound === false && <p style={{ margin: 0 }}>Original source link is not in the body. The saved source record and required attribution remain protected separately.</p>}
                          {report.checks.map((check, index) => <p key={index} style={{ margin: 0 }}>• {check}</p>)}
                          {report.links.length > 0 && <details>
                            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Review article links ({report.links.length})</summary>
                            <div style={{ display: 'grid', gap: 7, padding: 8, maxHeight: 240, overflowY: 'auto' }}>
                              {report.links.map((link, index) => <div key={`${index}-${link.original}`} style={{ overflowWrap: 'anywhere', borderBottom: '1px solid #dbeafe', paddingBottom: 6 }}>
                                <strong>{link.domain || 'Unrecognized URL'}</strong> {link.insecure ? '(HTTP — review)' : ''}<br />
                                <small>Original: {link.original}</small>
                                {link.removed > 0 && <><br /><small>Suggested: {link.cleaned}</small></>}
                              </div>)}
                            </div>
                          </details>}
                          {report.changed ? <details>
                            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Preview proposed cleaned article</summary>
                            <pre style={{ maxHeight: 260, overflowY: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', background: '#fff', padding: 10 }}>{report.cleaned}</pre>
                          </details> : <small>No tracking or formatting changes suggested.</small>}
                        </div>
                      })()}
                      <small>Changes are local until you click the existing Save editorial draft button. Link inspection does not confirm a website is trustworthy or that facts are correct.</small>
                    </div>
                    <Suspense fallback={lazyPanelFallback('editorial tools')}>
                    <PrimeEditorialPipeline
                      item={item}
                      sourceText={(researchGate[item.id] && (researchGate[item.id].ready !== true || researchGate[item.id].text !== String(sourcePaste[item.id] || '').trim())) || (/THE PRIME MEDIA.*EDITORIAL RESEARCH PACK/i.test(String(sourcePaste[item.id] || '')) && !researchGate[item.id]?.ready) ? '' : (researchGate[item.id]?.ready === true && researchGate[item.id]?.text === String(sourcePaste[item.id] || '').trim() ? researchGate[item.id].text : sourceReports[item.id]?.cleaned || (item.full_text_permission === 'approved' ? extractSourceArticle(item.source_full_text || '', item.title, item.original_url).cleaned : ''))}
                      currentDraft={manualDrafts[item.id] || ''}
                      disabled={Boolean(manualSavingId) || Boolean(preparingId) || Boolean(reviewBusyId) || Boolean(convertingId)}
                      onApplyDraft={nextText => setManualDrafts(prev => ({ ...prev, [item.id]: nextText }))}
                      onSaveGeneratedDraft={async nextText => {
                        setManualDrafts(prev => ({ ...prev, [item.id]: nextText }))
                        return await saveManualDraft(item, nextText, 'local AI')
                      }}
                    />
                    </Suspense>
                    <Suspense fallback={lazyPanelFallback('article editor')}>
                    <PrimeArticleCanvas
                      title={item.title}
                      value={manualDrafts[item.id] || ''}
                      onChange={nextText => setManualDrafts(prev => ({ ...prev, [item.id]: nextText }))}
                      sourceName={item.source_name}
                      sourceDate={item.source_published_at}
                      sourceUrl={item.original_url}
                      sourceImages={availableImages}
                      sourceText={sourceReports[item.id]?.cleaned || item.source_full_text || item.source_excerpt || ''}
                      disabled={Boolean(manualSavingId)}
                    />
                    </Suspense>
                    {(() => {
                      const report = inspectDraft(manualDrafts[item.id], item, articleExtras[item.id])
                      return <div style={{ background: '#fff', border: '1px solid #cbd5e1', borderRadius: 9, padding: 12, fontSize: 13 }}>
                        <strong>Prime Bot · Draft quality screen (local)</strong>
                        <p style={{ margin: '7px 0' }}><strong>{report.words} words</strong> · {report.issues.length} editorial reminders · Automated screening only, not fact verification</p>
                        {report.issues.length > 0 ? <ul style={{ paddingLeft: 20, margin: 0 }}>{report.issues.map(issue => <li key={issue}>{issue}</li>)}</ul> :
                          <p style={{ margin: 0 }}>Basic completeness indicators found. Human verification and licensing checks are still required.</p>}
                        <button type="button" className="admin-button admin-light" style={{ marginTop: 10 }}
                          onClick={async () => {
                            const text = `THE PRIME MEDIA — EDITORIAL CHECKLIST\nHeadline: ${item.title}\nSource: ${item.original_url}\nWords: ${report.words}\n\n${report.issues.map(issue => '- ' + issue).join('\n') || 'No basic completeness reminders.'}\n\nFact checks and publication rights remain for an editor to verify.`
                            try { await navigator.clipboard.writeText(text); setToolNotice('Editorial checklist copied.') }
                            catch { setToolNotice('Copy unavailable; review the checklist on screen.') }
                          }}>Copy editorial checklist</button>
                      </div>
                    })()}
                    <div><button type="button" className="admin-button admin-primary"
                      disabled={Boolean(manualSavingId) || (manualDrafts[item.id] || '').trim().length < 80}
                      onClick={() => saveManualDraft(item)}>
                      {manualSavingId === item.id ? 'Saving editorial draft…' : hasDraft ? 'Save changes to pending draft' : 'Save editorial draft (pending review)'}
                    </button></div>
                  </div>
                )}

                {feedback && (
                  <p
                    role={feedback.type === 'error' ? 'alert' : 'status'}
                    style={{ margin: 0, padding: 10, borderRadius: 8, background: '#f1f5f9', color: feedback.type === 'error' ? '#991b1b' : '#334155' }}
                  >
                    {feedback.text}
                  </p>
                )}

                {reviewMessage && (
                  <p
                    role={reviewMessage.type === 'error' ? 'alert' : 'status'}
                    style={{ margin: 0, padding: 10, borderRadius: 8, background: '#f1f5f9', color: reviewMessage.type === 'error' ? '#991b1b' : '#334155' }}
                  >
                    {reviewMessage.text}
                  </p>
                )}

                {item.review_status === 'approved' && (
                  <div style={{ display: 'grid', gap: 12, padding: 16, borderRadius: 10, border: '1px solid #94a3b8', background: '#f8fafc' }}>
                    <strong>Website article draft</strong>
                    {hasWebsiteArticle ? (
                      <>
                        <p style={{ margin: 0, fontSize: 13 }}>
                          This approved item is linked to a website article. Open the linked record to check its current status and edit it if it is still an unpublished draft.
                        </p>
                        <small style={{ overflowWrap: 'anywhere' }}>Article ID: {item.published_article_id}</small>
                        {typeof onOpenWebsiteDraft === 'function' && (
                          <button
                            type="button"
                            className="admin-button admin-light"
                            onClick={() => onOpenWebsiteDraft(item.published_article_id)}
                            disabled={Boolean(convertingId) || Boolean(preparingId) || Boolean(reviewBusyId) || fetching || saving || queueLoading}
                          >
                            Edit linked website draft
                          </button>
                        )}
                        <button
                          type="button"
                          className="admin-button admin-primary"
                          disabled={!item.selected_media_id || Boolean(convertingId) || Boolean(preparingId) || Boolean(reviewBusyId) || fetching || saving || queueLoading}
                          onClick={() => createWebsiteDraft(item)}
                        >
                          {isConverting ? 'Updating existing draft…' : 'Apply selected photograph to existing draft'}
                        </button>
                        <small>This updates the existing unpublished draft only. It does not publish the article.</small>
                      </>
                    ) : (
                      <>
                        <p style={{ margin: 0, fontSize: 13, color: '#475569' }}>
                          Create a new unpublished draft from this human-approved briefing. You can edit the article in Articles before any separate publishing action.
                        </p>
                        <label style={{ display: 'grid', gap: 6, maxWidth: 300, fontSize: 13 }}>
                          Article category (suggested; review before conversion)
                          <select
                            style={fieldStyle}
                            value={draftCategories[item.id] || suggestedCategory(intelligence.get(item.id))}
                            disabled={isConverting || Boolean(convertingId)}
                            onChange={event => setDraftCategories(previous => ({ ...previous, [item.id]: event.target.value }))}
                          >
                            {ARTICLE_CATEGORIES.map(category => <option value={category} key={category}>{category}</option>)}
                          </select>
                        </label>
                        <div>
                          <button
                            type="button"
                            className="admin-button admin-primary"
                            disabled={Boolean(convertingId) || Boolean(preparingId) || Boolean(reviewBusyId) || fetching || saving || queueLoading}
                            onClick={() => createWebsiteDraft(item)}
                          >
                            {isConverting ? 'Creating website draft…' : 'Create Website Draft'}
                          </button>
                        </div>
                        <small>This only creates a Draft. It does not feature, schedule, break, or publish the article.</small>
                      </>
                    )}
                  </div>
                )}

                {readinessReports[item.id] && (
                   <div role={readinessReports[item.id].error ? 'alert' : 'status'}
                     style={{ border: '1px solid #cbd5e1', borderRadius: 10, background: '#f8fafc', padding: 14, display: 'grid', gap: 8 }}>
                     <strong>Linked website article — editorial readiness</strong>
                     {readinessReports[item.id].error ? (
                       <p style={{ margin: 0, color: '#991b1b' }}>{readinessReports[item.id].error}</p>
                     ) : (
                       <>
                         <p style={{ margin: 0, color: readinessReports[item.id].ready ? '#166534' : '#854d0e' }}>
                           {readinessReports[item.id].ready
                             ? 'All configured readiness fields passed. Editorial approval and current-version checks are still required.'
                             : 'Additional editing or verification is required before publication.'}
                         </p>
                         {Array.isArray(readinessReports[item.id].issues) && readinessReports[item.id].issues.length > 0 && (
                           <ul style={{ margin: 0, paddingLeft: 22 }}>
                             {readinessReports[item.id].issues.map((issue, index) => (
                               <li key={`${issue.field || 'issue'}-${index}`}>{issue.message || 'Complete the missing editorial requirement.'}</li>
                             ))}
                           </ul>
                         )}
                       </>
                     )}
                   </div>
                 )}
                 {convertMessage && (
                   <div
                     role={convertMessage.type === 'error' ? 'alert' : 'status'}
                     className={`prime-conversion-feedback ${convertMessage.type === 'error' ? 'is-error' : 'is-success'}`}
                   >
                     <span>{convertMessage.text}</span>
                     {convertMessage.type === 'success' && convertMessage.articleId && typeof onOpenWebsiteDraft === 'function' && (
                       <button
                         type="button"
                         className="admin-button admin-primary"
                         onClick={() => onOpenWebsiteDraft(convertMessage.articleId)}
                       >
                         Edit website draft
                       </button>
                     )}
                   </div>
                 )}

                {hasDraft && isExpanded && (
                  <div id={`editorial-preview-${item.id}`} style={{ borderRadius: 10, padding: 16, background: '#f8fafc', border: '1px solid #cbd5e1', display: 'grid', gap: 12 }}>
                    <strong>AI-assisted editorial briefing — not fact-checked</strong>
                    <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 14 }}>{item.rewritten_draft}</div>
                    <div style={{ borderTop: '1px solid #cbd5e1', paddingTop: 12 }}>
                      <strong>Verification and editorial notes</strong>
                      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 13, marginBottom: 0 }}>
                        {item.review_notes || 'No verification notes were saved.'}
                      </p>
                    </div>
                    <small>This preview is a private editorial record. Check the separate Website article draft section for any linked article.</small>
                  </div>
                )}

                {(isPending || (item.review_status === 'approved' && hasDraft)) && (
                  <div>
                    <button type="button" className="admin-button admin-light"
                      aria-expanded={openPhotoToolsId === item.id}
                      disabled={Boolean(openPhotoToolsId && openPhotoToolsId !== item.id) || autoBatch.running || !!manualSavingId || !!reviewBusyId || !!preparingId || !!convertingId}
                      onClick={() => setOpenPhotoToolsId(current => current === item.id ? null : item.id)}>
                      {openPhotoToolsId === item.id ? 'Close photograph desk' : 'Open photograph desk'}
                    </button>
                    {openPhotoToolsId === item.id && <Suspense fallback={lazyPanelFallback('image discovery')}>
                      <PrimeImageDiscovery key={item.id} item={item} initialOpen autoAttachSaved={false} onSave={savePhotoPlan} onSelectMedia={saveSelectedMedia} disabled={autoBatch.running || !!manualSavingId || !!reviewBusyId || !!preparingId || !!convertingId} />
                    </Suspense>}
                  </div>
                )}

                {isPending && isReviewOpen && (
                  <div id={`editorial-review-${item.id}`} style={{ border: '1px solid #94a3b8', borderRadius: 10, background: '#f8fafc', padding: 16, display: 'grid', gap: 12 }}>
                    <strong>Publication readiness checklist</strong>
                    <p style={{ margin: 0, fontSize: 13, color: '#475569' }}>
                      Keep this item pending while its details are incomplete. When the checks below are complete, mark it ready to become an unpublished website draft. Actual publication takes place separately in Articles.
                    </p>
                    <label style={{ display: 'grid', gap: 5, fontSize: 13 }}>
                      Readiness and verification notes (required)
                      <textarea
                        style={fieldStyle}
                        rows={3}
                        maxLength={2000}
                        disabled={Boolean(reviewBusyId)}
                        value={form.notes || ''}
                        placeholder="Record verified details, remaining context and image licensing…"
                        onChange={event => patchReviewForm(item.id, { notes: event.target.value })}
                      />
                    </label>
                    {hasDraft ? (
                      <div style={{ display: 'grid', gap: 9 }}>
                        <strong style={{ fontSize: 13 }}>Complete before moving to website drafts</strong>
                        <small>Minimum saved draft: 250 characters. These are editor attestations, not automated proof. Any mandatory publication fields are completed later in Articles.</small>
                        {[[
                          'headlineComplete', 'The final headline accurately reflects the verified story.'
                        ], [
                          'articleComplete', 'The full article has a clear lead, complete body, context and no placeholders.'
                        ], [
                          'visualPlanComplete', 'I have a licensed image and credit plan, or have documented that no image is suitable.'
                        ]].map(([key, label]) => (
                          <label key={key} style={{ display: 'flex', gap: 9, fontSize: 13, alignItems: 'flex-start' }}>
                            <input type="checkbox" checked={Boolean(form[key])} disabled={Boolean(reviewBusyId)} onChange={event => patchReviewForm(item.id, { [key]: event.target.checked })} />
                            {label}
                          </label>
                        ))}
                        <label style={{ display: 'flex', gap: 9, fontSize: 13, alignItems: 'flex-start' }}>
                          <input type="checkbox" checked={Boolean(form.factsChecked)} disabled={Boolean(reviewBusyId)} onChange={event => patchReviewForm(item.id, { factsChecked: event.target.checked })} />
                          I independently checked factual claims and context using reliable sources.
                        </label>
                        <label style={{ display: 'flex', gap: 9, fontSize: 13, alignItems: 'flex-start' }}>
                          <input type="checkbox" checked={Boolean(form.rightsChecked)} disabled={Boolean(reviewBusyId)} onChange={event => patchReviewForm(item.id, { rightsChecked: event.target.checked })} />
                          I confirmed content permissions and that the briefing is an original, permissible use.
                        </label>
                        <label style={{ display: 'flex', gap: 9, fontSize: 13, alignItems: 'flex-start' }}>
                          <input type="checkbox" checked={Boolean(form.attributionChecked)} disabled={Boolean(reviewBusyId)} onChange={event => patchReviewForm(item.id, { attributionChecked: event.target.checked })} />
                          I checked the source URL and correct attribution.
                        </label>
                      </div>
                    ) : (
                      <p style={{ margin: 0, fontSize: 13, color: '#854d0e' }}>
                        There is no saved article yet. Use Write Manual Draft (Free), save a complete article, then finish the readiness checklist. You can keep this article pending until it is complete.
                      </p>
                    )}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                      <button
                        type="button"
                        className="admin-button admin-primary"
                        disabled={isReviewSaving || Boolean(reviewBusyId) || !hasDraft || (item.rewritten_draft || '').trim().length < 250 || !form.headlineComplete || !form.articleComplete || !form.visualPlanComplete || !form.factsChecked || !form.rightsChecked || !form.attributionChecked || String(form.notes || '').trim().length < 15}
                        onClick={() => decideReview(item, 'approved')}
                      >
                        {isReviewSaving ? 'Checking readiness…' : 'Mark Ready for Website Draft'}
                      </button>
                      <button type="button" className="admin-button admin-light" disabled={isReviewSaving}
                        onClick={() => setOpenReviewId(null)}>
                        Keep Pending / Finish Later
                      </button>
                    </div>
                    <small>This uses the existing internal 'approved' queue status solely to unlock Create Website Draft; it does not publish. Items with missing details stay pending. Final publication requirements still apply in Articles before publishing.</small>
                  </div>
                )}
              </article>
            )
          })}
          <small>AI briefings are not independently fact-checked. Source rights, facts and attribution must be verified before authorization. Human-approved mode requires an authorized reviewer; automatic authorization requires a separate verified system process. Create Website Draft creates only an unpublished article through the secured database function; publication remains a separate action in Articles.</small>
        </div>
        }
        {workspaceTab === 'settings' && <>
        <form id="prime-news-sources" onSubmit={addSource} style={{ marginTop: 30, display: 'grid', gap: 12, maxWidth: 640 }}>
          <h4>Add a news source</h4>
          <p style={{ margin: 0, fontSize: 13, color: '#475569' }}>New sources are added disabled and unverified. Set the publisher homepage to make approved RSS feeds eligible for cross-publisher matching. Full-text research is a separate permission and requires a documented HTTPS licence or written permission reference; it never grants republication rights.</p>
          <label style={{ display: 'grid', gap: 5 }}>Source name
            <input style={fieldStyle} required minLength={2} maxLength={160} value={draft.name} disabled={saving}
              onChange={e => setDraft(prev => ({ ...prev, name: e.target.value }))} placeholder="Example: Partner newsroom" />
          </label>
          <label style={{ display: 'grid', gap: 5 }}>HTTPS feed / API URL
            <input style={fieldStyle} required type="url" value={draft.feed_url} disabled={saving}
              onChange={e => setDraft(prev => ({ ...prev, feed_url: e.target.value }))} placeholder="https://example.org/feed.xml" />
          </label>
          <label style={{ display: 'grid', gap: 5 }}>Source homepage (optional)
            <input style={fieldStyle} type="url" value={draft.source_homepage} disabled={saving}
              onChange={e => setDraft(prev => ({ ...prev, source_homepage: e.target.value }))} placeholder="https://example.org" />
          </label>
          <label style={{ display: 'grid', gap: 5 }}>Source type
            <select style={fieldStyle} value={draft.source_type} disabled={saving}
              onChange={e => setDraft(prev => ({ ...prev, source_type: e.target.value }))}>
              <option value="rss">RSS / Atom feed</option><option value="api">News API</option>
            </select>
          </label>
          <label style={{ display: 'grid', gap: 5 }}>Rights / licence notes (optional)
            <textarea style={fieldStyle} rows={3} value={draft.notes} disabled={saving}
              onChange={e => setDraft(prev => ({ ...prev, notes: e.target.value }))} placeholder="Licence, approved uses, source contact or terms URL" />
          </label>
          <button type="submit" className="admin-button admin-primary" disabled={saving}>{saving ? 'Saving…' : 'Add disabled source'}</button>
        </form>
        <h4 style={{ marginTop: 30 }}>Registered sources ({sources.length})</h4>
        {sources.length === 0 ? <p>No sources have been registered yet.</p> : (
          <div style={{ display: 'grid', gap: 12 }}>
            {sources.map(source => {
              const edit = sourceEdits[source.id] || sourceEditDefaults(source)
              let feedHost = ''
              let homepageHost = ''
              try { feedHost = new URL(source.feed_url).hostname.toLowerCase().replace(/^www\./, '') } catch { /* invalid feed shown as ineligible */ }
              try { homepageHost = new URL(edit.source_homepage).hostname.toLowerCase().replace(/^www\./, '') } catch { /* missing homepage shown as ineligible */ }
              const rssResearchEligible = Boolean(source.enabled && source.usage_permission === 'approved' && feedHost && homepageHost && publisherDomain(feedHost) === publisherDomain(homepageHost))
              return <div key={source.id} style={{ padding: 16, border: '1px solid #cbd5e1', borderRadius: 12, display: 'grid', gap: 10 }}>
                <strong>{source.name}</strong>
                <small style={{ overflowWrap: 'anywhere' }}>{source.feed_url} · {source.source_type.toUpperCase()}</small>
                <label style={{ display: 'grid', gap: 5 }}>Publisher homepage (HTTPS)
                  <input style={fieldStyle} type="url" value={edit.source_homepage} disabled={saving}
                    onChange={event => setSourceEdits(previous => ({ ...previous, [source.id]: { ...edit, source_homepage: event.target.value } }))}
                    placeholder="https://publisher.example" />
                </label>
                <label style={{ display: 'grid', gap: 5 }}>Rights / licence notes
                  <textarea style={fieldStyle} rows={2} value={edit.rights_notes} disabled={saving}
                    onChange={event => setSourceEdits(previous => ({ ...previous, [source.id]: { ...edit, rights_notes: event.target.value } }))}
                    placeholder="Describe the documented feed / research use terms. Do not claim rights that have not been granted." />
                </label>
                <label style={{ display: 'grid', gap: 5 }}>Rights reference (HTTPS licence URL or internal permission record)
                  <input style={fieldStyle} type="text" value={edit.rights_evidence_url} disabled={saving}
                    onChange={event => setSourceEdits(previous => ({ ...previous, [source.id]: { ...edit, rights_evidence_url: event.target.value } }))}
                    placeholder="https://publisher.example/terms-or-permission-record" />
                </label>
                <label style={{ display: 'flex', gap: 9, alignItems: 'flex-start', fontSize: 13 }}>
                  <input type="checkbox" checked={Boolean(edit.full_text_authorized)} disabled={saving}
                    onChange={event => setSourceEdits(previous => ({ ...previous, [source.id]: { ...edit, full_text_authorized: event.target.checked } }))} />
                  <span>I confirm that written terms or permission explicitly authorize full-article text extraction for internal editorial research. This does not authorize republication or copying the article onto The Prime Media.</span>
                </label>
                <label style={{ display: 'flex', gap: 9, alignItems: 'flex-start', fontSize: 13 }}>
                  <input type="checkbox" checked={Boolean(edit.full_text_reuse_authorized)} disabled={saving}
                    onChange={event => setSourceEdits(previous => ({ ...previous, [source.id]: { ...edit, full_text_reuse_authorized: event.target.checked } }))} />
                  <span>I separately confirm documented commercial reuse rights for original editorial reporting. This does not authorize verbatim republication unless the licence explicitly allows it.</span>
                </label>
                <label style={{ display: 'flex', gap: 9, alignItems: 'flex-start', fontSize: 13 }}>
                  <input type="checkbox" checked={Boolean(edit.image_reuse_authorized)} disabled={saving}
                    onChange={event => setSourceEdits(previous => ({ ...previous, [source.id]: { ...edit, image_reuse_authorized: event.target.checked } }))} />
                  <span>I separately confirm the documented licence permits reuse of images supplied by this RSS feed. Each image still requires human review and attribution.</span>
                </label>
                <label style={{ display: 'grid', gap: 5 }}>Research priority (1 = highest)
                  <input style={fieldStyle} type="number" min={1} max={1000} step={1} value={edit.research_priority} disabled={saving}
                    onChange={event => setSourceEdits(previous => ({ ...previous, [source.id]: { ...edit, research_priority: event.target.value } }))} />
                </label>
                <small>Saved rights status: {source.rights_status || 'not reviewed'}</small>
                <small style={{ color: rssResearchEligible ? '#166534' : '#92400e' }}>
                  Independent RSS matching: {rssResearchEligible ? 'eligible' : 'not eligible yet'} — approved + enabled source and matching publisher domains for the feed and homepage are required.
                </small>
                <small style={{ color: '#475569' }}>
                  Full-text research: {source.full_text_research_allowed === true ? 'authorized for internal research' : 'not authorized'} · Full-text draft reuse: {source.commercial_republication_allowed === true ? 'approved by separate permission' : 'not approved'} · RSS image reuse: {source.image_reuse_allowed === true ? 'approved by separate permission' : 'not approved'}.
                </small>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button type="button" className="admin-button admin-primary" disabled={saving}
                    onClick={() => saveSourceDetails(source)}>Save publisher details</button>
                </div>
                <label style={{ display: 'grid', gap: 5 }}>Content usage permission
                  <select style={fieldStyle} value={source.usage_permission} disabled={saving}
                    onChange={event => updateSource(source, { usage_permission: event.target.value, enabled: event.target.value === 'approved' ? source.enabled : false })}>
                    <option value="unverified">Unverified — do not ingest</option>
                    <option value="approved">Approved — permission documented</option>
                    <option value="denied">Denied — do not ingest</option>
                  </select>
                </label>
                <label style={{ display: 'flex', gap: 9, alignItems: 'center' }}>
                  <input type="checkbox" checked={source.enabled} disabled={saving || source.usage_permission !== 'approved'}
                    onChange={event => updateSource(source, { enabled: event.target.checked })} />
                  Enabled for RSS fetching
                </label>
                <label style={{ display: 'flex', gap: 9, alignItems: 'center' }}>
                  <input type="checkbox" checked={Boolean(source.public_wire_enabled)} disabled={saving || !source.enabled || source.usage_permission !== 'approved' || source.source_type !== 'rss'}
                    onChange={event => updateSource(source, { public_wire_enabled: event.target.checked })} />
                  Show external headlines in the public Live News Wire
                </label>
                <label style={{ display: 'flex', gap: 9, alignItems: 'center' }}>
                  <input type="checkbox" checked={source.attribution_required} disabled={saving}
                    onChange={event => updateSource(source, { attribution_required: event.target.checked })} />
                  Attribution required by source licence
                </label>
                <div><button type="button" className="admin-button admin-light" disabled={saving} onClick={() => deleteSource(source)}>Remove source</button></div>
              </div>
            })}
          </div>
        )}
        </>}
      </>}
      </div>
    </section>
  )
}

