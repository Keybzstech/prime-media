import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import './SponsoredStoryDisclosure.css'

export default function SponsoredStoryDisclosure({ articleId }) {
  const [disclosure, setDisclosure] = useState(null)

  useEffect(() => {
    let active = true
    setDisclosure(null)
    if (!articleId || !supabase) return () => { active = false }

    supabase.from('sponsored_story_disclosures')
      .select('sponsor_name,disclosure_text')
      .eq('article_id', articleId)
      .eq('status', 'published')
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active) return
        if (error) {
          console.warn('Sponsored-story disclosure could not be loaded:', error.message)
          setDisclosure(null)
        } else {
          setDisclosure(data || null)
        }
      })
    return () => { active = false }
  }, [articleId])

  if (!disclosure) return null
  return (
    <aside className="prime-sponsored-disclosure" aria-label="Sponsored content disclosure">
      <span className="prime-sponsored-disclosure-label">SPONSORED CONTENT</span>
      <p>{disclosure.disclosure_text}</p>
      <small>Presented in partnership with <strong>{disclosure.sponsor_name}</strong>.</small>
    </aside>
  )
}
