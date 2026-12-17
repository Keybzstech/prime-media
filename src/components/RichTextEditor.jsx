import { useEffect, useState } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Link from '@tiptap/extension-link'
import Image from '@tiptap/extension-image'
import Underline from '@tiptap/extension-underline'
import './RichTextEditor.css'

// Preserve editorial image attribution in the article HTML.
// The public article renderer must also display/retain these attributes.
const EditorialImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      'data-credit': {
        default: null,
        parseHTML: element => element.getAttribute('data-credit'),
        renderHTML: attributes => attributes['data-credit'] ? { 'data-credit': attributes['data-credit'] } : {}
      },
      'data-license': {
        default: null,
        parseHTML: element => element.getAttribute('data-license'),
        renderHTML: attributes => attributes['data-license'] ? { 'data-license': attributes['data-license'] } : {}
      },
      'data-source': {
        default: null,
        parseHTML: element => element.getAttribute('data-source'),
        renderHTML: attributes => attributes['data-source'] ? { 'data-source': attributes['data-source'] } : {}
      }
    }
  }
})

const EMPTY_MEDIA = {
  url: '', alt: '', credit: '', license: '', source: '', rightsConfirmed: false
}

function safeHttpsUrl(raw) {
  const url = new URL(String(raw || '').trim())
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('Use an HTTPS URL without embedded credentials.')
  }
  return url.toString()
}

function escapeHtml(value) {
  return String(value || '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

export default function RichTextEditor({
  value, onChange, onUploadImage, disabled = false, searchContext = ''
}) {
  const [mediaOpen, setMediaOpen] = useState(false)
  const [media, setMedia] = useState(EMPTY_MEDIA)
  const [selectedFile, setSelectedFile] = useState(null)
  const [mediaBusy, setMediaBusy] = useState(false)
  const [mediaError, setMediaError] = useState('')
  const [searchQuery, setSearchQuery] = useState(searchContext)

  useEffect(() => {
    if (mediaOpen) setSearchQuery(String(searchContext || ''))
  }, [mediaOpen, searchContext])

  const editor = useEditor({
    extensions: [
      StarterKit,
      Underline,
      Link.configure({
        openOnClick: false,
        autolink: true,
        defaultProtocol: 'https',
        HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' }
      }),
      EditorialImage.configure({ allowBase64: false })
    ],
    content: value || '',
    editable: !disabled,
    onUpdate: ({ editor: current }) => onChange?.(current.getHTML()),
    editorProps: {
      attributes: {
        class: 'newsroom-editor-content',
        'aria-label': 'Article body'
      }
    }
  })

  useEffect(() => {
    if (!editor) return
    const next = value || ''
    if (next !== editor.getHTML()) {
      editor.commands.setContent(next, { emitUpdate: false })
    }
  }, [editor, value])

  useEffect(() => { editor?.setEditable(!disabled) }, [editor, disabled])

  function patchMedia(patch) {
    setMedia(previous => ({ ...previous, ...patch }))
    setMediaError('')
  }

  function openMediaPicker() {
    setSelectedFile(null)
    setMedia(EMPTY_MEDIA)
    setMediaError('')
    setMediaOpen(true)
  }

  function addLink() {
    if (!editor || disabled) return
    const current = editor.getAttributes('link').href || 'https://'
    const url = window.prompt('Enter link URL:', current)
    if (url === null) return
    if (!url.trim()) {
      editor.chain().focus().unsetLink().run()
      return
    }
    try {
      const validUrl = new URL(url.trim())
      if (!['https:', 'http:'].includes(validUrl.protocol)) throw new Error()
      editor.chain().focus().extendMarkRange('link')
        .setLink({ href: validUrl.toString() }).run()
    } catch {
      window.alert('Enter a valid HTTP or HTTPS URL.')
    }
  }

  async function insertMedia(event) {
    event.preventDefault()
    if (!editor || disabled || mediaBusy) return
    setMediaError('')

    if (!media.alt.trim() || media.alt.trim().length < 5) {
      setMediaError('Add descriptive alternative text (at least five characters).')
      return
    }
    if (!media.credit.trim() || !media.license.trim() || !media.rightsConfirmed) {
      setMediaError('Record the creator/credit, reuse rights, and confirm permission.')
      return
    }
    if (!selectedFile && !media.source.trim()) {
      setMediaError('Record the original image source or license evidence URL.')
      return
    }

    let source = ''
    try {
      if (media.source.trim()) source = safeHttpsUrl(media.source)
      let imageUrl
      if (selectedFile) {
        if (!onUploadImage) throw new Error('Image uploads are not configured for this editor.')
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(selectedFile.type)) {
          throw new Error('Use a JPG, PNG, or WebP image.')
        }
        if (selectedFile.size > 10 * 1024 * 1024) {
          throw new Error('Choose an image smaller than 10 MB.')
        }
        setMediaBusy(true)
        imageUrl = await onUploadImage(selectedFile)
      } else {
        imageUrl = media.url
      }
      imageUrl = safeHttpsUrl(imageUrl)
      // The original image URL and licensing fields are part of the saved HTML.
      // Use only images you are authorized to publish.
      const attrs = {
        src: imageUrl,
        alt: media.alt.trim(),
        title: media.credit.trim(),
        'data-credit': media.credit.trim(),
        'data-license': media.license.trim(),
        'data-source': source || imageUrl
      }
      const caption = `Image: ${media.credit.trim()} · ${media.license.trim()}`
      editor.chain().focus().setImage(attrs)
        .insertContent(`<p>${escapeHtml(caption)}</p>`).run()
      setMediaOpen(false)
      setMedia(EMPTY_MEDIA)
      setSelectedFile(null)
    } catch (error) {
      setMediaError(error.message || 'Could not insert this image.')
    } finally {
      setMediaBusy(false)
    }
  }

  if (!editor) return <p>Loading editor…</p>

  const controls = [
    ['Bold', 'B', () => editor.chain().focus().toggleBold().run(), editor.isActive('bold')],
    ['Italic', 'I', () => editor.chain().focus().toggleItalic().run(), editor.isActive('italic')],
    ['Underline', 'U', () => editor.chain().focus().toggleUnderline().run(), editor.isActive('underline')],
    ['Heading 2', 'H2', () => editor.chain().focus().toggleHeading({ level: 2 }).run(), editor.isActive('heading', { level: 2 })],
    ['Heading 3', 'H3', () => editor.chain().focus().toggleHeading({ level: 3 }).run(), editor.isActive('heading', { level: 3 })],
    ['Bulleted list', '• List', () => editor.chain().focus().toggleBulletList().run(), editor.isActive('bulletList')],
    ['Numbered list', '1. List', () => editor.chain().focus().toggleOrderedList().run(), editor.isActive('orderedList')],
    ['Quote', '❝', () => editor.chain().focus().toggleBlockquote().run(), editor.isActive('blockquote')]
  ]

  const fieldStyle = {
    width: '100%', padding: '10px', border: '1px solid #cbd5e1',
    borderRadius: 8, boxSizing: 'border-box'
  }

  return (
    <div className="newsroom-editor">
      <div className="newsroom-editor-toolbar" role="toolbar" aria-label="Article formatting">
        {controls.map(([label, text, action, active]) => (
          <button key={label} type="button" title={label} aria-label={label}
            aria-pressed={active} className={active ? 'active' : ''}
            disabled={disabled} onClick={action}>{text}</button>
        ))}
        <button type="button" disabled={disabled} onClick={addLink}>Link</button>
        <button type="button" disabled={disabled} onClick={openMediaPicker}>
          Insert image
        </button>
        <button type="button" disabled={disabled || !editor.can().undo()}
          aria-label="Undo" onClick={() => editor.chain().focus().undo().run()}>↶</button>
        <button type="button" disabled={disabled || !editor.can().redo()}
          aria-label="Redo" onClick={() => editor.chain().focus().redo().run()}>↷</button>
      </div>
      <EditorContent editor={editor} />

      {mediaOpen && (
        <div role="dialog" aria-modal="true" aria-label="Insert licensed article image"
          style={{ position: 'relative', marginTop: 16, border: '1px solid #94a3b8',
            borderRadius: 12, padding: 18, background: '#f8fafc' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <strong>Insert article image</strong>
            <button type="button" disabled={mediaBusy}
              onClick={() => setMediaOpen(false)}>Close</button>
          </div>
          <p style={{ fontSize: 13 }}>
            Search for a relevant image, verify its license, and supply the original
            source and credit before inserting it. Search results are not usage permission.
          </p>
          <div style={{ display: 'grid', gap: 10 }}>
            <label>Search image subject
              <input style={fieldStyle} value={searchQuery}
                placeholder="e.g. Nairobi renewable energy"
                onChange={event => setSearchQuery(event.target.value)} />
            </label>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <a href={`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(searchQuery || 'news photography')}`}
                target="_blank" rel="noopener noreferrer">Search Google Images</a>
              <a href={`https://commons.wikimedia.org/wiki/Special:MediaSearch?type=image&search=${encodeURIComponent(searchQuery || 'news')}`}
                target="_blank" rel="noopener noreferrer">Search Wikimedia Commons</a>
            </div>
            <label>Or upload an owned/licensed image (JPG, PNG, WebP; max 10 MB)
              <input type="file" accept="image/jpeg,image/png,image/webp"
                disabled={mediaBusy || !onUploadImage}
                onChange={event => {
                  const file = event.target.files?.[0] || null
                  setSelectedFile(file)
                  event.target.value = ''
                  setMediaError('')
                }} />
            </label>
            {selectedFile && <small>Selected: {selectedFile.name}</small>}
            {!onUploadImage && <small>Uploads require the existing onUploadImage callback.</small>}
            {!selectedFile && <label>Direct HTTPS image URL
              <input style={fieldStyle} type="url" value={media.url}
                placeholder="https://example.org/photo.jpg"
                onChange={event => patchMedia({ url: event.target.value })} />
            </label>}
            <label>Descriptive alternative text
              <input style={fieldStyle} required value={media.alt}
                placeholder="Describe what is visible in the photo"
                onChange={event => patchMedia({ alt: event.target.value })} />
            </label>
            <label>Photographer / creator credit
              <input style={fieldStyle} required value={media.credit}
                placeholder="Photographer or image owner"
                onChange={event => patchMedia({ credit: event.target.value })} />
            </label>
            <label>License / permission details
              <input style={fieldStyle} required value={media.license}
                placeholder="e.g. CC BY 4.0, owned photo, written permission"
                onChange={event => patchMedia({ license: event.target.value })} />
            </label>
            <label>Original image / license evidence URL
              <input style={fieldStyle} type="url" value={media.source}
                placeholder="https://commons.wikimedia.org/wiki/File:..."
                onChange={event => patchMedia({ source: event.target.value })} />
            </label>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              <input type="checkbox" checked={media.rightsConfirmed}
                onChange={event => patchMedia({ rightsConfirmed: event.target.checked })} />
              I have checked that this specific image can legally be used on
              this commercial news website, with the recorded attribution.
            </label>
            {mediaError && <p role="alert" style={{ color: '#991b1b', margin: 0 }}>{mediaError}</p>}
            <button type="button" className="admin-button admin-primary"
              disabled={disabled || mediaBusy} onClick={insertMedia}>
              {mediaBusy ? 'Uploading image…' : 'Insert image into article'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
