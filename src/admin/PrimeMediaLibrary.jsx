import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import {
  BUCKET,
  TABLE,
  optimizeFile,
  validateMedia,
  mediaPhoto
} from './PrimeMediaLibrary.mjs'
import { publicHttps } from './PrimeImageDiscovery.mjs'

const blank = {
  title: '',
  url: '',
  page: '',
  author: '',
  kind: '',
  version: '4.0',
  alt: '',
  caption: ''
}

const MAX_REMOTE_BYTES = 10 * 1024 * 1024

async function assertMediaAccess() {
  const { data, error } = await supabase.rpc('prime_media_can_manage_images')
  if (error) throw new Error('Could not verify newsroom image permissions: ' + error.message)
  if (data !== true) throw new Error('Image library access has not been delegated to this newsroom account.')
  return true
}

async function downloadImageCandidate(candidate) {
  const sourceUrl = publicHttps(candidate?.url)
  const queueId = String(candidate?.queueId || '')
  const { data: sessionData, error: sessionError } =
    await supabase.auth.getSession()

  const token = sessionData?.session?.access_token

  if (sessionError || !token) {
    throw new Error('Your newsroom session expired. Sign in again.')
  }

  const publisherSource = ['publisher_source_unverified', 'publisher_permission'].includes(candidate?.rightsBasis)
  if (publisherSource && !queueId) {
    throw new Error('The publisher image is not linked to a newsroom queue item.')
  }

  const base = String(
    import.meta.env.VITE_SUPABASE_URL || supabase.supabaseUrl || ''
  ).replace(/\/+$/, '')

  const anonKey = String(
    supabase.supabaseKey ||
    import.meta.env.VITE_SUPABASE_ANON_KEY ||
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    ''
  )

  if (!base || !anonKey) {
    throw new Error('Supabase URL or public API key is not configured.')
  }

  const response = await fetch(`${base}/functions/v1/news-image-download`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      apikey: anonKey
    },
    body: JSON.stringify({
      queue_id: queueId || null,
      image_url: sourceUrl,
      source_page: publicHttps(candidate?.page),
      provider: candidate?.provider || '',
      provider_id: candidate?.id || '',
      licence: candidate?.licence || '',
      licence_url: candidate?.licenceUrl || '',
      rights_basis: candidate?.rightsBasis || 'licensed_provider'
    }),
    signal: AbortSignal.timeout(30000)
  })

  if (!response.ok) {
    let detail = ''
    try {
      detail = (await response.json())?.error || ''
    } catch {
      // Keep the HTTP status when the function response is not JSON.
    }

    throw new Error(
      detail ||
      `Secure image download failed (HTTP ${response.status}).`
    )
  }

  const blob = await response.blob()
  const mime = String(
    response.headers.get('x-original-content-type') || ''
  ).split(';')[0].trim().toLowerCase()

  if (
    blob.size < 1 ||
    blob.size > MAX_REMOTE_BYTES ||
    !['image/jpeg', 'image/png', 'image/webp'].includes(mime)
  ) {
    throw new Error('The image provider returned an unsupported or oversized image.')
  }

  let verifiedCreator = ''
  try { verifiedCreator = decodeURIComponent(response.headers.get('x-prime-media-verified-creator') || '') } catch { verifiedCreator = '' }
  return { blob, mime, rightsVerified: response.headers.get('x-prime-media-rights-verified') === 'true', verifiedCreator }
}

function imageChanges(image) {
  return (
    'Converted to WebP' +
    (
      image.width !== image.originalWidth ||
      image.height !== image.originalHeight
        ? '; resized'
        : ''
    )
  )
}

function optionalValue(value) {
  const text = String(value ?? '').trim()
  return text || null
}

export default function PrimeMediaLibrary({
  onSelect,
  disabled = false,
  selectLabel = 'Use in this draft',
  candidate = null,
  initialSearch = '',
  verifiedOnly = false
}) {
  const [rows, setRows] = useState([])
  const [search, setSearch] = useState(initialSearch)
  const [wide, setWide] = useState(false)
  const [file, setFile] = useState(null)
  const [form, setForm] = useState(blank)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [open, setOpen] = useState(false)
  const [remoteAlt, setRemoteAlt] = useState('')
  const [remoteCaption, setRemoteCaption] = useState('')
  const [remoteCredit, setRemoteCredit] = useState('')

  const lock = useRef(false)
  const input = useRef(null)
  const autoAttempt = useRef('')

  const patch = (key, value) => {
    setForm(previous => ({ ...previous, [key]: value }))
  }

  const storageUrl = row => {
    if (!row?.object_path) return ''
    return supabase.storage.from(BUCKET).getPublicUrl(row.object_path).data.publicUrl
  }

  async function load() {
    await assertMediaAccess()
    let query = supabase.from(TABLE).select('*')
    if (verifiedOnly) query = query.eq('rights_status', 'verified')
    const { data, error } = await query
      .order('created_at', { ascending: false })
      .limit(200)

    if (error) throw error
    setRows(data || [])
  }

  async function refresh() {
    if (lock.current) return

    lock.current = true
    setBusy(true)

    try {
      await load()
      setMsg('Media library refreshed.')
    } catch (error) {
      setMsg(`Could not refresh media library: ${error?.message || 'Unknown error'}`)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    if (open) {
      refresh()
    }
  }, [open])

  useEffect(() => {
    if (!candidate) {
      setRemoteAlt('')
      setRemoteCaption('')
      setRemoteCredit('')
      return
    }

    const description = String(
      candidate.description || candidate.title || ''
    ).replace(/\s+/g, ' ').trim()

    setRemoteAlt(description.slice(0, 500))
    setRemoteCaption(String(candidate.title || description).slice(0, 500))
    setRemoteCredit(String(candidate.author || '').trim().slice(0, 450))
  }, [candidate?.id])

  async function selectExisting(row) {
    if (!onSelect || disabled || busy) return

    try {
      if (verifiedOnly && row.rights_status !== 'verified') throw new Error('Historical recovery requires verified reuse rights.')
      const publicUrl = storageUrl(row)
      await onSelect(mediaPhoto(row, publicUrl))
      setMsg('Registered photograph selected. Review its metadata before publication.')
    } catch (error) {
      setMsg(`Photograph could not be attached: ${error?.message || 'Unknown error'}`)
    }
  }

  useEffect(() => {
    if (!candidate?.autoAttach || !candidate.autoToken || disabled || busy || lock.current) return
    if (autoAttempt.current === candidate.autoToken) return

    autoAttempt.current = candidate.autoToken
    void importSelectedCandidate()
  }, [candidate?.autoToken, disabled, busy])

  async function importSelectedCandidate() {
    if (lock.current || disabled || !candidate) return

    lock.current = true
    setBusy(true)
    setMsg('Preparing the selected online photograph...')

    let registrationCompleted = false
    let uploadedObjectPath = ''

    try {
      const publisherSource = ['publisher_source_unverified', 'publisher_permission'].includes(candidate.rightsBasis)

      if (verifiedOnly && publisherSource) throw new Error('Publisher images require independent rights verification before historical attachment.')

      if (!publisherSource && candidate.provider === 'External image') {
        throw new Error('External image URLs cannot be imported using browser-supplied licence claims. Upload a local copy only after an editor has confirmed the reuse rights.')
      }

      if (!publisherSource && !candidate.usable) {
        throw new Error(
          'This photograph does not have verified reusable licence metadata.'
        )
      }

      const sourceUrl = publicHttps(candidate.url)
      const sourcePage = publicHttps(candidate.page)

      if (!sourceUrl || !sourcePage) {
        throw new Error('Original image or source page URL is invalid.')
      }

      const { data: auth, error: authError } = await supabase.auth.getUser()

      if (authError || !auth?.user) {
        throw new Error('Sign in again.')
      }

      await assertMediaAccess()

      let licence = ''
      let licenceUrl = null
      let kind = null
      let version = '4.0'

      if (publisherSource) {
        licence = 'Publisher source — rights not verified'
      } else {
        const suppliedLicence = String(candidate.licence || '').trim()

        if (suppliedLicence === 'CC0 1.0') {
          kind = 'cc0'
        } else if (suppliedLicence === 'Public domain') {
          kind = 'pdm'
        } else {
          const match = suppliedLicence.match(
            /^CC (BY|BY-SA) (1\.0|2\.0|2\.5|3\.0|4\.0)$/
          )

          if (!match) {
            throw new Error('Unsupported image licence.')
          }

          kind = match[1] === 'BY-SA' ? 'by-sa' : 'by'
          version = match[2]
        }
      }

      setMsg('Downloading the original photograph...')

      let blob
      let mime

      const downloaded = await downloadImageCandidate(candidate)
      if ((verifiedOnly || candidate.autoAttach) && !downloaded.rightsVerified) throw new Error('Provider rights verification did not pass. No image was registered.')
      blob = downloaded.blob
      mime = downloaded.mime

      if (
        !blob ||
        blob.size < 1 ||
        blob.size > MAX_REMOTE_BYTES ||
        !['image/jpeg', 'image/png', 'image/webp'].includes(mime)
      ) {
        throw new Error('The source did not return a supported image up to 10 MB.')
      }

      const extension = mime === 'image/jpeg'
        ? 'jpg'
        : mime === 'image/png'
          ? 'png'
          : 'webp'

      const remoteFile = new File(
        [blob],
        `online-photograph.${extension}`,
        { type: mime }
      )

      setMsg('Optimizing photograph and checking for duplicates...')

      const image = await optimizeFile(remoteFile)
      const author = String(downloaded.rightsVerified
        ? downloaded.verifiedCreator
        : (remoteCredit || candidate.author || ''))
        .trim()
        .slice(0, 450)

      let mediaRecord

      if (publisherSource) {
        mediaRecord = {
          title: String(candidate.title || 'Publisher-supplied photograph')
            .trim()
            .slice(0, 500),
          url: sourceUrl,
          page: sourcePage,
          author,
          licence,
          licenceUrl
        }
      } else {
        mediaRecord = validateMedia({
          title: candidate.title,
          url: sourceUrl,
          page: sourcePage,
          author,
          kind,
          version
        }, {
          width: image.originalWidth,
          height: image.originalHeight
        })

        licence = mediaRecord.licence
        licenceUrl = mediaRecord.licenceUrl
      }

      if (!mediaRecord.title) {
        throw new Error('A photograph title is required.')
      }

      if (author.length > 450) {
        throw new Error('Photographer/source credit must not exceed 450 characters.')
      }

      const { data: existing, error: duplicateError } = await supabase
        .from(TABLE)
        .select('*')
        .eq('sha256', image.hash)
        .maybeSingle()

      if (duplicateError) throw duplicateError

      if (existing) {
        if ((verifiedOnly || candidate.autoAttach) && existing.rights_status !== 'verified') throw new Error('An identical unverified record already exists. An authorized editor must reconcile its rights before attachment.')
        if (!existing.object_path) {
          throw new Error(
            'An identical photograph exists but its storage object path is missing. Administrator reconciliation is required.'
          )
        }

        setRows(previous => [
          existing,
          ...previous.filter(row => row.id !== existing.id)
        ].slice(0, 200))

        if (onSelect) {
          try {
            await onSelect(mediaPhoto(existing, storageUrl(existing)), { candidateRecordId: candidate.candidateRecordId || null, automatic: candidate.autoAttach === true })
            setMsg('Photograph already registered. The existing media record was attached.')
          } catch (error) {
            setMsg(
              'Photograph already registered, but attachment failed: ' +
              (error?.message || 'Unknown error')
            )
          }
        } else {
          setMsg('Photograph already exists in the media library. No duplicate upload was made.')
        }

        return
      }

      const objectPath = `verified/${image.hash}.webp`
      const storage = supabase.storage.from(BUCKET)

      setMsg('Uploading optimized photograph to Supabase Storage...')

      const { error: uploadError } = await storage.upload(
        objectPath,
        image.blob,
        {
          contentType: 'image/webp',
          upsert: false
        }
      )

      if (uploadError) {
        throw new Error('Storage upload failed: ' + uploadError.message)
      }
      uploadedObjectPath = objectPath

      const changes = `Imported online source; ${imageChanges(image)}`

      const payload = {
        sha256: image.hash,
        object_path: objectPath,
        title: mediaRecord.title,
        original_url: mediaRecord.url || null,
        source_page: mediaRecord.page || null,
        credit: author ? `${author} (${changes})` : null,
        licence: licence || null,
        licence_url: licenceUrl || null,
        alt_text: candidate.autoAttach
          ? String(candidate.title || '').slice(0, 500)
          : optionalValue(remoteAlt),
        caption: candidate.autoAttach
          ? ('File / illustrative photograph: ' + String(candidate.title || '')).slice(0, 500)
          : optionalValue(remoteCaption),
        width: image.width,
        height: image.height,
        bytes: image.blob.size,
        rights_status: publisherSource || !downloaded.rightsVerified ? 'unverified' : 'verified',
        created_by: auth.user.id
      }

      setMsg('Registering photograph...')

      const { data: inserted, error: insertError } = await supabase
        .from(TABLE)
        .insert(payload)
        .select('*')
        .single()

      if (insertError) {
        throw new Error(
          'Image uploaded but registration failed: ' +
          insertError.message +
          `. Storage object retained for administrator reconciliation: ${objectPath}`
        )
      }

      registrationCompleted = true
      uploadedObjectPath = ''

      setRows(previous => [inserted, ...previous].slice(0, 200))

      if (onSelect) {
        try {
          await onSelect(mediaPhoto(inserted, storageUrl(inserted)), { candidateRecordId: candidate.candidateRecordId || null, automatic: candidate.autoAttach === true })
          setMsg(
            `Photograph registered and attached. ${image.width} × ${image.height} WebP. Rights: ${inserted.rights_status}.`
          )
        } catch (error) {
          setMsg(
            `Photograph registered successfully, but queue attachment failed: ${error?.message || 'Unknown error'}. The registered image remains in the library.`
          )
        }
      } else {
        setMsg(
          `SUCCESS: Photograph registered. ${image.width} × ${image.height} WebP. Rights: ${inserted.rights_status}.`
        )
      }

    } catch (error) {
      let cleanupNote = ''
      if (uploadedObjectPath && !registrationCompleted) {
        try {
          const { data: reference, error: referenceError } = await supabase
            .from(TABLE).select('id').eq('object_path', uploadedObjectPath).maybeSingle()
          if (referenceError || reference) {
            cleanupNote = ` Temporary object retained for safety and administrator reconciliation: ${uploadedObjectPath}.`
          } else {
            const { error: cleanupError } = await supabase.storage.from(BUCKET).remove([uploadedObjectPath])
            cleanupNote = cleanupError
              ? ` Storage cleanup needs administrator attention: ${uploadedObjectPath}.`
              : ' Temporary storage upload was cleaned up.'
          }
        } catch {
          cleanupNote = ` Storage cleanup needs administrator attention: ${uploadedObjectPath}.`
        }
      }
      setMsg(
        registrationCompleted
          ? `Photograph registered, but a later step failed: ${error?.message || 'Unknown error'}`
          : `IMPORT FAILED: ${error?.message || 'Unexpected image import error.'}${cleanupNote}`
      )
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  async function save() {
    if (lock.current || disabled || !file) return
    if (verifiedOnly) { setMsg('Local uploads cannot be attached in historical recovery until their rights are verified.'); return }

    lock.current = true
    setBusy(true)
    setMsg('Checking newsroom image permissions...')
    let uploadedObjectPath = ''
    let registrationCompleted = false

    try {
      const { data: auth, error: authError } = await supabase.auth.getUser()

      if (authError || !auth?.user) {
        throw new Error('Sign in again.')
      }

      await assertMediaAccess()

      if (!String(form.title || '').trim()) {
        throw new Error('Enter a photograph title.')
      }

      setMsg('Optimizing photograph...')

      const image = await optimizeFile(file)
      const mediaRecord = validateMedia(form, {
        width: image.originalWidth,
        height: image.originalHeight
      })

      if (String(mediaRecord.author || '').length > 450) {
        throw new Error('Photographer/source credit must not exceed 450 characters.')
      }

      setMsg('Checking for duplicate photographs...')

      const { data: existing, error: duplicateError } = await supabase
        .from(TABLE)
        .select('*')
        .eq('sha256', image.hash)
        .maybeSingle()

      if (duplicateError) throw duplicateError

      if (existing) {
        if (!existing.object_path) {
          throw new Error(
            'An identical photograph exists but its storage object path is missing. Administrator reconciliation is required.'
          )
        }

        setRows(previous => [
          existing,
          ...previous.filter(row => row.id !== existing.id)
        ].slice(0, 200))

        if (onSelect) {
          try {
            await onSelect(mediaPhoto(existing, storageUrl(existing)))
            setMsg('Photograph already registered. The existing media record was attached.')
          } catch (error) {
            setMsg(
              'Photograph already registered, but attachment failed: ' +
              (error?.message || 'Unknown error')
            )
          }
        } else {
          setMsg('This photograph is already registered. No duplicate upload was made.')
        }

        return
      }

      const objectPath = `verified/${image.hash}.webp`
      const storage = supabase.storage.from(BUCKET)

      setMsg(
        `Uploading optimized photograph (${Math.round(image.blob.size / 1024)} KB)...`
      )

      const { error: uploadError } = await storage.upload(
        objectPath,
        image.blob,
        {
          contentType: 'image/webp',
          upsert: false
        }
      )

      if (uploadError) {
        throw new Error('Image upload failed: ' + uploadError.message)
      }
      uploadedObjectPath = objectPath

      const payload = {
        sha256: image.hash,
        object_path: objectPath,
        title: mediaRecord.title,
        original_url: mediaRecord.url || null,
        source_page: mediaRecord.page || null,
        credit: mediaRecord.author
          ? `${mediaRecord.author} (${imageChanges(image)})`
          : null,
        licence: mediaRecord.licence || null,
        licence_url: mediaRecord.licenceUrl || null,
        alt_text: optionalValue(form.alt),
        caption: optionalValue(form.caption),
        width: image.width,
        height: image.height,
        bytes: image.blob.size,
        rights_status: 'unverified',
        created_by: auth.user.id
      }

      setMsg('Registering photograph...')

      const { data: inserted, error: insertError } = await supabase
        .from(TABLE)
        .insert(payload)
        .select('*')
        .single()

      if (insertError) {
        throw new Error('Image registration failed: ' + insertError.message)
      }
      registrationCompleted = true
      uploadedObjectPath = ''

      setRows(previous => [inserted, ...previous].slice(0, 200))

      setMsg(
        `SUCCESS: Photograph registered. ${image.width} × ${image.height} WebP. ` +
        `${Math.round(image.blob.size / 1024)} KB. Rights remain unverified. ` +
        'Not attached or published.'
      )

      setFile(null)
      setForm(blank)

      if (input.current) {
        input.current.value = ''
      }

      try {
        await load()
      } catch {
        setMsg(
          'SUCCESS: Photograph registered, but the gallery could not refresh. Use Refresh media library.'
        )
      }

    } catch (error) {
      let cleanupNote = ''
      if (uploadedObjectPath && !registrationCompleted) {
        try {
          const { data: reference, error: referenceError } = await supabase
            .from(TABLE).select('id').eq('object_path', uploadedObjectPath).maybeSingle()
          if (referenceError || reference) {
            cleanupNote = ` Temporary object retained for safety and administrator reconciliation: ${uploadedObjectPath}.`
          } else {
            const { error: cleanupError } = await supabase.storage.from(BUCKET).remove([uploadedObjectPath])
            cleanupNote = cleanupError
              ? ` Storage cleanup needs administrator attention: ${uploadedObjectPath}.`
              : ' Temporary storage upload was cleaned up.'
          }
        } catch {
          cleanupNote = ` Storage cleanup needs administrator attention: ${uploadedObjectPath}.`
        }
      }
      setMsg('UPLOAD FAILED: ' + (error?.message || 'Unexpected error.') + cleanupNote)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const queryTerms = search.toLowerCase().split(/[^a-z0-9]+/).filter(term => term.length > 2)
  const filtered = rows.filter(row => {
    const haystack = [
      row.title, row.credit, row.caption, row.licence, row.alt_text,
      row.keywords, row.category, row.tags
    ].map(value => String(value || '').toLowerCase()).join(' ')
    return (!wide || (row.width >= 1200 && row.width >= row.height)) &&
      (!search.trim() || queryTerms.some(term => haystack.includes(term)))
  }).sort((a, b) => {
    const score = row => {
      const title = String(row.title || '').toLowerCase()
      const text = [row.title, row.caption, row.alt_text, row.keywords, row.category, row.tags]
        .map(value => String(value || '').toLowerCase()).join(' ')
      return queryTerms.reduce((total, term) => total + (title.includes(term) ? 4 : text.includes(term) ? 1 : 0), 0)
    }
    return score(b) - score(a) || new Date(b.created_at || 0) - new Date(a.created_at || 0)
  })

  return (
    <details
      onKeyDown={event => {
        if (event.key === 'Enter' && event.target.tagName === 'INPUT') {
          event.preventDefault()
        }
      }}
      onToggle={event => setOpen(event.currentTarget.open)}
      style={{
        border: '1px solid #93c5fd',
        borderRadius: 10,
        padding: 12,
        margin: '12px 0'
      }}
    >
      <summary style={{ fontWeight: 700, cursor: 'pointer' }}>
        Phase 17D.3 · Media library
      </summary>

      <p style={{ fontSize: 13, color: '#475569', margin: '10px 0' }}>
        Register real photographs in the existing public news-images bucket.
        Uploaded images are publicly accessible. Wikimedia Commons and Openverse
        licences are rechecked server-side before verified status is assigned.
        Local uploads and publisher-sourced images remain unverified until an
        editor checks their source, usage rights and attribution. Importing or
        attaching a photograph does not authorize publication.
      </p>

      {candidate && (
        <section style={{
          border: '1px solid #86efac',
          borderRadius: 8,
          padding: 12,
          marginBottom: 12
        }}>
          <strong>Import selected online photograph</strong>

          <div style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(120px, 220px) 1fr',
            gap: 12,
            alignItems: 'start',
            marginTop: 8
          }}>
            <img
              src={candidate.thumb || candidate.url}
              alt={candidate.title || 'Selected photograph'}
              loading="lazy"
              referrerPolicy="no-referrer"
              style={{
                width: '100%',
                maxHeight: 150,
                objectFit: 'contain',
                background: '#f1f5f9',
                borderRadius: 6
              }}
            />

            <div>
              <strong>{candidate.title}</strong>
              <p style={{ margin: '4px 0', fontSize: 13 }}>
                {candidate.provider} · {candidate.licence || 'Rights not verified'} · {candidate.author || 'Credit not supplied'}
              </p>
              {candidate.page && (
                <a href={candidate.page} target="_blank" rel="noopener noreferrer">
                  Inspect original source and rights
                </a>
              )}
            </div>
          </div>

          <label>
            Photographer / source credit (optional; verified provider credit is retained)
            <input
              style={{ display: 'block', width: '100%' }}
              maxLength={450}
              value={remoteCredit}
              disabled={busy || disabled}
              onChange={event => setRemoteCredit(event.target.value)}
            />
          </label>

          <label>
            Alternative text (optional)
            <input
              style={{ display: 'block', width: '100%' }}
              maxLength={500}
              value={remoteAlt}
              disabled={busy || disabled}
              onChange={event => setRemoteAlt(event.target.value)}
            />
          </label>

          <label>
            Photograph caption (optional)
            <input
              style={{ display: 'block', width: '100%' }}
              maxLength={500}
              value={remoteCaption}
              disabled={busy || disabled}
              onChange={event => setRemoteCaption(event.target.value)}
            />
          </label>

          <p style={{ fontSize: 12, color: '#92400e', margin: '8px 0' }}>
            Rights status: {
              candidate.rightsBasis === 'publisher_source_unverified'
                ? 'Unverified publisher source. The uploaded file will be publicly accessible; do not publish until rights are cleared.'
                : candidate.licence || 'Licence metadata unavailable'
            }
          </p>

          <button
            type="button"
            className="admin-button admin-primary"
            disabled={
              busy ||
              disabled ||
              !candidate.usable || candidate.provider === 'External image'
            }
            onClick={importSelectedCandidate}
          >
            {busy ? 'Importing photograph...' : candidate.provider === 'External image' ? 'External source requires manual rights review' : 'Import, register and attach photograph'}
          </button>
        </section>
      )}

      <div style={{ display: 'grid', gap: 8 }}>
        <label>
          Original local image (JPG, PNG or WebP)
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={busy || disabled}
            onChange={event => setFile(event.target.files?.[0] || null)}
          />
        </label>

        {[
          ['title', 'Title', true],
          ['url', 'Original image HTTPS URL (optional)', false],
          ['page', 'Original source page HTTPS URL (optional)', false],
          ['author', 'Photographer / credit (optional)', false],
          ['alt', 'Alternative text (optional)', false],
          ['caption', 'Caption (optional)', false]
        ].map(([key, label, required]) => (
          <label key={key}>
            {label}
            <input
              style={{ display: 'block', width: '100%' }}
              maxLength={key === 'url' || key === 'page' ? 2000 : 500}
              value={form[key]}
              aria-required={required}
              disabled={busy || disabled}
              onChange={event => patch(key, event.target.value)}
            />
          </label>
        ))}

        <label>
          Licence (optional)
          <select
            value={form.kind}
            disabled={busy || disabled}
            onChange={event => patch('kind', event.target.value)}
          >
            <option value="">Not specified</option>
            <option value="by">CC BY</option>
            <option value="by-sa">CC BY-SA</option>
            <option value="cc0">CC0</option>
            <option value="pdm">Public domain mark</option>
          </select>
        </label>

        {['by', 'by-sa'].includes(form.kind) && (
          <label>
            Licence version
            <select
              value={form.version}
              disabled={busy || disabled}
              onChange={event => patch('version', event.target.value)}
            >
              {['4.0', '3.0', '2.5', '2.0', '1.0'].map(version => (
                <option key={version} value={version}>{version}</option>
              ))}
            </select>
          </label>
        )}

        <button
          type="button"
          className="admin-button admin-primary"
          disabled={busy || disabled || !file || !form.title.trim()}
          onClick={save}
        >
          {busy ? 'Processing photograph...' : 'Optimize and register photograph'}
        </button>
      </div>

      <p role="status" aria-live="polite" style={{ marginTop: 10, fontWeight: 600 }}>
        {msg}
      </p>

      <button
        type="button"
        className="admin-button admin-light"
        disabled={busy}
        onClick={refresh}
      >
        Refresh media library
      </button>

      <p>
        <input
          aria-label="Search media library"
          placeholder="Search title, credit or caption"
          value={search}
          onChange={event => setSearch(event.target.value)}
        />
        {' '}
        <label>
          <input
            type="checkbox"
            checked={wide}
            onChange={event => setWide(event.target.checked)}
          />
          {' '}Landscape ≥1200 px
        </label>
      </p>

      <p>{filtered.length} matching registered images (latest 200)</p>

      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
        gap: 10
      }}>
        {filtered.map(row => (
          <article
            key={row.id}
            style={{
              border: '1px solid #ddd',
              padding: 8,
              overflowWrap: 'anywhere',
              borderRadius: 6
            }}
          >
            <img
              src={storageUrl(row)}
              alt={row.alt_text || row.title}
              loading="lazy"
              style={{
                width: '100%',
                height: 130,
                objectFit: 'contain',
                background: '#f8fafc',
                borderRadius: 4
              }}
            />

            <strong style={{ display: 'block', fontSize: 13, marginTop: 5 }}>
              {row.title}
            </strong>

            <p style={{ margin: '4px 0', fontSize: 11, color: '#64748b' }}>
              {row.width} × {row.height} · {Math.round(Number(row.bytes || 0) / 1024)} KB
              <br />
              {row.credit || 'Credit not supplied'}
              <br />
              {row.licence || 'Licence not supplied'}
              <br />
              Rights status: {row.rights_status || 'unverified'}
            </p>

            {row.source_page && (
              <a
                href={row.source_page}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  fontSize: 11,
                  display: 'block',
                  marginBottom: 5,
                  color: '#2563eb'
                }}
              >
                Original source page
              </a>
            )}

            {onSelect && (
              <button
                type="button"
                className="admin-button admin-light"
                disabled={disabled || busy || (verifiedOnly && row.rights_status !== 'verified')}
                onClick={() => selectExisting(row)}
                style={{ width: '100%', fontSize: 11 }}
              >
                {selectLabel}
              </button>
            )}
          </article>
        ))}
      </div>
    </details>
  )
}
