import { useEffect, useState } from 'react'
import { statisticsAllowed, setStatisticsPreference } from '../lib/readerStatistics.mjs'
import { safeJsonLd } from '../lib/publicSeo.mjs'
import PrimeMediaFooter from './PrimeMediaFooter.jsx'

const CONTACT_EMAIL = String(import.meta.env.VITE_PUBLIC_CONTACT_EMAIL || '').trim()
const CONTACT_PHONE = String(import.meta.env.VITE_PUBLIC_CONTACT_PHONE || '').trim()
const PUBLISHER_NAME = String(import.meta.env.VITE_PUBLIC_PUBLISHER_NAME || 'THE PRIME MEDIA').trim()
const COMPANY_NAME = String(import.meta.env.VITE_PUBLIC_COMPANY_NAME || '').trim()
const HEADQUARTERS = String(import.meta.env.VITE_PUBLIC_HEADQUARTERS || '').trim()

const PAGES = {
  about: {
    title: 'About THE PRIME MEDIA',
    description: 'Learn about THE PRIME MEDIA, its publication focus and newsroom purpose.'
  },
  'editorial-standards': {
    title: 'Editorial Standards',
    description: 'How THE PRIME MEDIA approaches accuracy, attribution, corrections, images and automation.'
  },
  corrections: {
    title: 'Corrections Policy',
    description: 'How readers can report factual errors and how THE PRIME MEDIA handles corrections.'
  },
  contact: {
    title: 'Contact THE PRIME MEDIA',
    description: 'Contact information for THE PRIME MEDIA publisher and newsroom.'
  },
  privacy: {
    title: 'Privacy Policy',
    description: 'How THE PRIME MEDIA handles reader information, newsletter consent, retention and unsubscribe requests.'
  }
}

function PageLinks() {
  return (
    <nav className="public-info-links" aria-label="Publication information">
      <a href="/">Home</a>
      <a href="/about/">About</a>
      <a href="/editorial-standards/">Editorial standards</a>
      <a href="/corrections/">Corrections</a>
      <a href="/contact/">Contact</a>
      <a href="/privacy/">Privacy</a>
    </nav>
  )
}

export default function PublicInfoPage({ page }) {
  const config = PAGES[page] || PAGES.about
  const [statisticsEnabled, setStatisticsEnabled] = useState(() => statisticsAllowed())
  useEffect(() => {
    const sync = () => setStatisticsEnabled(statisticsAllowed())
    window.addEventListener('storage', sync)
    window.addEventListener('focus', sync)
    return () => { window.removeEventListener('storage', sync); window.removeEventListener('focus', sync) }
  }, [])

  useEffect(() => {
    const canonical = `${window.location.origin}/${page}/`
    document.title = `${config.title} | THE PRIME MEDIA`
    const setMeta = (name, content) => {
      let meta = document.head.querySelector(`meta[name="${name}"]`)
      if (!meta) {
        meta = document.createElement('meta')
        meta.name = name
        document.head.appendChild(meta)
      }
      meta.content = content
    }
    setMeta('description', config.description)
    let link = document.head.querySelector('link[rel="canonical"]')
    if (!link) {
      link = document.createElement('link')
      link.rel = 'canonical'
      document.head.appendChild(link)
    }
    link.href = canonical
    let schema = document.getElementById('prime-media-structured-data')
    if (!schema) {
      schema = document.createElement('script')
      schema.id = 'prime-media-structured-data'
      schema.type = 'application/ld+json'
      document.head.appendChild(schema)
    }
    schema.textContent = safeJsonLd({
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: config.title,
      description: config.description,
      url: canonical,
      isPartOf: { '@type': 'WebSite', name: 'THE PRIME MEDIA', url: `${window.location.origin}/` },
      publisher: { '@type': 'NewsMediaOrganization', name: PUBLISHER_NAME, url: `${window.location.origin}/` }
    })
  }, [page, config.title, config.description])

  return (
    <div className="site public-info-site">
      <header className="masthead">
        <a className="brand public-info-brand" href="/">THE PRIME MEDIA</a>
        <p>Independent news. Informed communities.</p>
      </header>
      <PageLinks />
      <main className="public-info-main">
        <article className="article-reader">
          <h1>{config.title}</h1>
          {page === 'about' && (
            <>
              <p>THE PRIME MEDIA is a digital news publication covering Kenya, Africa and international developments. Our purpose is to help readers understand public-interest events through clear, accurate and useful reporting.</p>
              <h2>Publication information</h2>
              <p><strong>Publication:</strong> {PUBLISHER_NAME}</p>
              <p><strong>Publishing company:</strong> {COMPANY_NAME || 'Company and ownership details are to be supplied by the publisher.'}</p>
              <p><strong>Headquarters:</strong> {HEADQUARTERS || 'Publisher location details are to be supplied.'}</p>
              <p>Articles identify their contributor where a named author is supplied. Stories published under the newsroom desk carry the publication desk byline.</p>
            </>
          )}
          {page === 'editorial-standards' && (
            <>
              <h2>Accuracy and verification</h2>
              <p>Newsroom staff should verify material claims against primary records, direct statements or reliable independent reporting. Allegations must be attributed and must not be presented as established fact.</p>
              <h2>Fairness and context</h2>
              <p>Articles should explain relevant context, distinguish reporting from opinion and give affected parties a fair opportunity to respond where appropriate.</p>
              <h2>Sources and attribution</h2>
              <p>Source records and evidence are retained in the newsroom for editorial review. Public articles should use concise, meaningful attribution rather than a raw list of links.</p>
              <h2>Images and media rights</h2>
              <p>Featured images must be relevant to the story. The newsroom must verify image origin and rights before publication, and must not invent creator, licence or permission information.</p>
              <h2>Automation and editorial responsibility</h2>
              <p>Automation may assist with research, drafting, formatting and image discovery. It must not fabricate facts, quotations, sources or rights information. Editorial responsibility remains with the publication, and automated publication is permitted only under the administrator-controlled safeguards configured in the newsroom.</p>
              <h2>Advertising and sponsored material</h2>
              <p>Paid placements and sponsored content must be clearly identified and must not be presented as independent editorial reporting.</p>
            </>
          )}
          {page === 'corrections' && (
            <>
              <p>THE PRIME MEDIA aims to correct material factual errors clearly and promptly. When a correction is made, the article should explain what was corrected and when, without changing publication dates merely to make an older story appear new.</p>
              <p>Readers who identify a possible factual error can contact the newsroom using the details on our <a href="/contact/">Contact page</a>. Please include the article URL, the passage in question and any supporting evidence.</p>
              {CONTACT_EMAIL ? <p>Email: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a></p> : <p>Publisher contact details must be configured before this page can receive correction requests.</p>}
            </>
          )}
          {page === 'privacy' && (
            <>
              <h2>Reader information</h2>
              <p>THE PRIME MEDIA collects only the information needed to provide a requested service, respond to enquiries, protect the website and operate reader features. We do not sell reader personal information.</p>
              <h2>Newsletter consent</h2>
              <p>Newsletter messages are sent only after affirmative consent. Breaking-news alerts require a separate, optional consent choice. A newsletter signup is not treated as consent to unrelated marketing.</p>
              <h2>Use and retention</h2>
              <p>Email addresses and consent records are used to confirm subscriptions, deliver the selected publication updates, prevent abuse and honour preference changes. Access to subscriber records is restricted to authorised newsroom administrators and service processes.</p>
              <h2>Unsubscribe and preferences</h2>
              <p>Readers can unsubscribe using the link in each email. Where available, readers can change newsletter and breaking-alert preferences independently. A restricted suppression list may retain the minimum information needed to honour an unsubscribe request and prevent accidental re-enrolment.</p>
              <h2>Local reading preferences</h2>
              <p>Followed sections, saved stories and recently opened story IDs may be stored in the reader’s browser on that device. These local preferences are not sent to the newsroom as a personal profile.</p>
              <h2>Optional readership statistics</h2>
              <p>If you opt in, Prime Media sends the article ID and random browser and session identifiers to count article reads. This is pseudonymous measurement, not a personal reading profile. Statistics are off by default and separate from likes, newsletter consent and local reading preferences.</p>
              <div className="reader-statistics-consent">
                <label>
                  <input type="checkbox" checked={statisticsEnabled} onChange={event => {
                    const enabled = event.currentTarget.checked
                    if (setStatisticsPreference(enabled)) setStatisticsEnabled(enabled)
                  }} aria-describedby="privacy-statistics-note" />
                  <span><strong>Allow article-read statistics</strong><small id="privacy-statistics-note">Turning this off stops future article-read tracking and clears the dedicated identifiers on this device. Previously recorded statistics are not automatically deleted.</small></span>
                </label>
              </div>
              <h2>Contact</h2>
              {CONTACT_EMAIL ? <p>For privacy enquiries, contact <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.</p> : <p>Publisher contact details must be configured before a privacy enquiry email can be displayed.</p>}
            </>
          )}
          {page === 'contact' && (
            <>
              <p>For editorial enquiries, corrections and publication matters, contact the publisher using the details below.</p>
              {CONTACT_EMAIL && <p><strong>Email:</strong> <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a></p>}
              {CONTACT_PHONE && <p><strong>Telephone:</strong> {CONTACT_PHONE}</p>}
              {HEADQUARTERS && <p><strong>Publisher address:</strong> {HEADQUARTERS}</p>}
              {COMPANY_NAME && <p><strong>Publishing company:</strong> {COMPANY_NAME}</p>}
              {(!CONTACT_EMAIL || !COMPANY_NAME) && <p className="public-info-warning"><strong>Publisher transparency details are incomplete.</strong> The publication owner must configure a working contact email and the publishing company or legal publisher name before public launch and before applying for Google News surfaces.</p>}
            </>
          )}
          <p className="public-info-back"><a href="/">← Return to the latest news</a></p>
        </article>
      </main>
      <PrimeMediaFooter />
    </div>
  )
}
