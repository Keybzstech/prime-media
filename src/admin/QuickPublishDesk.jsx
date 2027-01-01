import { useMemo, useState } from 'react'
import './QuickPublishDesk.css'

// Navigation only: the existing editor, RPCs and permissions remain authoritative.
export default function QuickPublishDesk({ articles = [], navGroups = [], canEdit, onEditDraft, onRevise, onNavigate, onCreate, busy }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const allowed = useMemo(() => new Set(navGroups.flatMap(group => group.items.map(([id]) => id))), [navGroups])
  const matches = useMemo(() => {
    const q = query.trim().toLocaleLowerCase()
    return articles.filter(a => a?.id && ['published', 'draft'].includes(a.status) &&
      (filter === 'all' || a.status === filter) && (!q || [a.title, a.category, a.author_name, a.slug].join(' ').toLocaleLowerCase().includes(q)))
      .slice().sort((a,b) => String(b.updated_at || b.published_at || '').localeCompare(String(a.updated_at || a.published_at || '')))
  }, [articles, query, filter])
  const shortcuts = [
    ['articles','All articles','Manage drafts and published stories'],
    ['editorial','Review & publish','Approve and schedule'],
    ['revisions','Published revisions','Review private changes'],
  ].filter(([id]) => allowed.has(id))
  return <section className="pm-quick" aria-labelledby="pm-quick-title">
    <header className="pm-quick-heading"><div><p className="pm-quick-kicker">PRIME MEDIA / NEWSROOM</p><h3 id="pm-quick-title">Quick Publish Desk</h3><p>Create, edit and publish from one workspace.</p></div>{canEdit && <button type="button" className="pm-quick-create" disabled={busy} onClick={onCreate}>+ New article</button>}</header>
    <div className="pm-quick-links">{shortcuts.map(([id,label,detail]) => <button type="button" key={id} disabled={busy} onClick={() => onNavigate(id)}><strong>{label}</strong><span>{detail}</span></button>)}</div>
    {canEdit && <div className="pm-quick-edit"><h4>Update a headline or article</h4><p>Published stories open a private revision; draft stories open the existing editor.</p><div className="pm-quick-filters"><label>Search articles<input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Headline, category or author" /></label><label>Status<select value={filter} onChange={e => setFilter(e.target.value)}><option value="all">All editable stories</option><option value="published">Published</option><option value="draft">Drafts</option></select></label></div><p role="status">{matches.length} matching {matches.length === 1 ? 'story' : 'stories'}{matches.length > 10 ? ' · showing first 10' : ''}</p>{matches.length === 0 && <p>No editable stories match your search.</p>}<div className="pm-quick-results">{matches.slice(0,10).map(a => <div key={a.id} className="pm-quick-story"><div><strong>{a.title || 'Untitled draft'}</strong><small>{a.status === 'published' ? 'Published' : 'Draft'} · {a.category || 'News'}</small></div><button type="button" disabled={busy} onClick={() => a.status === 'published' ? onRevise(a) : onEditDraft(a)}>{a.status === 'published' ? 'Revise' : 'Edit'}</button></div>)}</div></div>}
  </section>
}
