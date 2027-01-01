import { useEffect, useState } from 'react'
import NewsletterSignup from './NewsletterSignup.jsx'
import { supabase } from '../supabaseClient'
import { DEFAULT_PUBLIC_SITE_NAVIGATION, normalizePublicSiteNavigation, publicTopicHref, safePublicHref } from '../lib/publicSiteNavigation.mjs'
import './PrimeMediaFooter.css'

const SOCIAL_MARKS = {
  facebook: 'f', x: 'X', instagram: '◎', youtube: '▶', tiktok: '♪', whatsapp: '◉', linkedin: 'in', telegram: '➤', 'contact-newsroom': '✉'
}

function ExternalLink({ href, children, className }) {
  const external = /^https:\/\//i.test(href)
  return <a className={className} href={href} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{children}</a>
}

export default function PrimeMediaFooter() {
  const [config, setConfig] = useState(() => normalizePublicSiteNavigation(DEFAULT_PUBLIC_SITE_NAVIGATION))

  useEffect(() => {
    if (!supabase) return undefined
    let active = true
    const load = async () => {
      try {
        const { data, error } = await supabase
          .from('prime_public_site_navigation')
          .select('config')
          .eq('id', 1)
          .maybeSingle()
        if (error) throw error
        if (active && data?.config) setConfig(normalizePublicSiteNavigation(data.config))
      } catch {
        // The built-in public-safe defaults keep the footer usable before the
        // navigation migration is deployed or when the network is unavailable.
      }
    }
    load()
    const channel = supabase.channel('prime-public-site-navigation-footer')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'prime_public_site_navigation' }, load)
      .subscribe()
    return () => {
      active = false
      if (channel) supabase.removeChannel(channel)
    }
  }, [])

  const topics = config.topics.filter(topic => topic.active && topic.showInFooter)
  const year = new Date().getFullYear()
  const copyright = config.copyrightText.replace(/\{year\}/g, String(year))

  return (
    <footer className="prime-site-footer">
      <div className="prime-site-footer-inner">
        <div className="prime-site-footer-brand">
          <span className="prime-site-footer-brand-mark" aria-hidden="true">PM</span>
          <div>
            <a href="/" className="prime-site-footer-wordmark">{config.brandName}</a>
            <p>{config.tagline}</p>
          </div>
        </div>

        <div className="prime-site-footer-columns">
          {config.footerColumns.map(column => {
            if (column.kind === 'topics') {
              return (
                <section className="prime-site-footer-column" key={column.id} aria-labelledby={`prime-footer-${column.id}`}>
                  <h2 id={`prime-footer-${column.id}`}>{column.title}</h2>
                  <ul className="prime-site-footer-topic-list">
                    {topics.map(topic => (
                      <li key={topic.id}>
                        <ExternalLink href={publicTopicHref(topic.label)} className="prime-site-footer-topic-link">{topic.label}</ExternalLink>
                        {topic.children.some(child => child.active) && (
                          <ul>
                            {topic.children.filter(child => child.active).map(child => (
                              <li key={child.id}><ExternalLink href={publicTopicHref(child.label)}>{child.label}</ExternalLink></li>
                            ))}
                          </ul>
                        )}
                      </li>
                    ))}
                    {topics.length === 0 && <li><a href="/">Browse the latest news</a></li>}
                  </ul>
                </section>
              )
            }

            const items = column.items.filter(item => item.enabled && safePublicHref(item.url, { social: column.kind === 'social' }))
            const visibleItems = column.kind === 'social' && items.length === 0
              ? [{ id: 'contact-newsroom', label: 'Contact the newsroom', url: '/contact/', enabled: true }]
              : items

            return (
              <section className={`prime-site-footer-column ${column.kind === 'social' ? 'is-social' : ''}`} key={column.id} aria-labelledby={`prime-footer-${column.id}`}>
                <h2 id={`prime-footer-${column.id}`}>{column.title}</h2>
                <ul>
                  {visibleItems.map(item => {
                    const href = safePublicHref(item.url, { social: column.kind === 'social' })
                    if (!href) return null
                    const mark = column.kind === 'social' ? SOCIAL_MARKS[item.id] || item.label.slice(0, 2) : null
                    return (
                      <li key={item.id}>
                        <ExternalLink href={href}>
                          {column.kind === 'social' && <span className="prime-site-footer-social-mark" aria-hidden="true">{mark}</span>}
                          <span>{item.label}</span>
                        </ExternalLink>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          })}
        </div>

        <NewsletterSignup />

        <div className="prime-site-footer-bottom">
          <p>{copyright}</p>
          <nav aria-label="Legal and publication links">
            {config.legalLinks.filter(item => item.enabled && safePublicHref(item.url)).map(item => (
              <ExternalLink key={item.id} href={safePublicHref(item.url)}>{item.label}</ExternalLink>
            ))}
          </nav>
        </div>
      </div>
    </footer>
  )
}
