import { externalCandidate, publicHttps } from './PrimeImageDiscovery.mjs'

export const BUCKET = 'news-images'
export const TABLE = 'newsroom_verified_media'

export function rankWeb(rows, dimensions = {}) {
  const seen = new Set()

  return rows
    .filter(candidate => {
      const url = publicHttps(candidate.url)
      if (!url || seen.has(url)) return false
      seen.add(url)
      return true
    })
    .sort((a, b) => {
      const rank = candidate => {
        const dimension = dimensions[candidate.url] || {}
        return (
          (dimension.width >= 1200 ? 4 : 0) +
          (dimension.width >= dimension.height && dimension.width > 0 ? 2 : 0) +
          (dimension.width > 0 ? 1 : 0)
        )
      }

      return rank(b) - rank(a)
    })
}

export function targetDimensions(width, height, max = 1920) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > 40000000
  ) {
    throw new Error('Image dimensions invalid or exceed 40 megapixels.')
  }

  const ratio = Math.min(1, max / Math.max(width, height))

  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio))
  }
}

export async function sha256(blob) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
    ),
    byte => byte.toString(16).padStart(2, '0')
  ).join('')
}

export function validateMedia(form, dimensions) {
  return externalCandidate({
    ...form,
    width: dimensions.width,
    height: dimensions.height
  })
}

export function mediaPhoto(row, url) {
  if (!publicHttps(url)) {
    throw new Error('Storage URL unavailable.')
  }

  const licence = row.licence_url
    ? `${row.licence || 'Licence not supplied'} — ${row.licence_url}`
    : row.licence || null

  return {
    hero_image_media_id: row.id,
    hero_image: url,
    hero_image_alt: row.alt_text || null,
    hero_image_caption: row.caption || null,
    hero_image_credit: row.credit || null,
    hero_image_license: licence,
    hero_image_source: row.source_page || null
  }
}

// Accepts JPG, PNG or WebP up to 25 MB, then progressively resizes and
// compresses the image to a WebP below 5 MB. Original dimensions are checked
// against the 40-megapixel safety limit before canvas processing.
export async function optimizeFile(file) {
  const MAX_INPUT_BYTES = 25 * 1024 * 1024
  const MAX_OUTPUT_BYTES = 5 * 1024 * 1024 - 64 * 1024
  const acceptedTypes = ['image/jpeg', 'image/png', 'image/webp']

  if (
    !file ||
    !acceptedTypes.includes(file.type) ||
    file.size < 1 ||
    file.size > MAX_INPUT_BYTES
  ) {
    throw new Error('Choose a JPG, PNG or WebP photograph up to 25 MB.')
  }

  let bitmap

  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('Could not decode the selected photograph.')
  }

  try {
    const originalWidth = bitmap.width
    const originalHeight = bitmap.height

    targetDimensions(originalWidth, originalHeight)

    const maxEdges = [1920, 1700, 1500, 1300, 1100, 900, 800]
    const qualities = [0.86, 0.82, 0.78, 0.74, 0.70, 0.66, 0.62, 0.58]

    let bestSize = 0
    const attempted = new Set()

    for (const maxEdge of maxEdges) {
      const dimensions = targetDimensions(
        originalWidth,
        originalHeight,
        maxEdge
      )

      const key = `${dimensions.width}x${dimensions.height}`

      if (attempted.has(key)) continue
      attempted.add(key)

      const canvas = document.createElement('canvas')
      canvas.width = dimensions.width
      canvas.height = dimensions.height

      const context = canvas.getContext('2d')

      if (!context) {
        throw new Error('Image processing canvas unavailable.')
      }

      context.imageSmoothingEnabled = true
      context.imageSmoothingQuality = 'high'
      context.drawImage(
        bitmap,
        0,
        0,
        dimensions.width,
        dimensions.height
      )

      for (const quality of qualities) {
        const blob = await new Promise((resolve, reject) => {
          canvas.toBlob(
            result => {
              if (!result) {
                reject(new Error('WebP compression failed.'))
                return
              }

              resolve(result)
            },
            'image/webp',
            quality
          )
        })

        if (blob.type !== 'image/webp') {
          throw new Error('WebP encoding is unavailable.')
        }

        bestSize = Math.min(bestSize || Infinity, blob.size)

        if (blob.size <= MAX_OUTPUT_BYTES) {
          return {
            blob,
            width: dimensions.width,
            height: dimensions.height,
            originalWidth,
            originalHeight,
            hash: await sha256(blob)
          }
        }
      }
    }

    throw new Error(
      `Image could not be compressed below 5 MB. ` +
      `Best result: ${(bestSize / 1048576).toFixed(2)} MB.`
    )
  } finally {
    bitmap.close()
  }
}
