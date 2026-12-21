import { summarizeRoutinePublishing } from './PrimeRoutinePublishing.mjs'
import './PrimeRoutinePublishing.css'
import { articlePath } from '../lib/publicRoutes.mjs'
const time = value => value ? new Date(value).toLocaleString('en-KE',{timeZone:'Africa/Nairobi',dateStyle:'medium',timeStyle:'short'}) : 'Not recorded'
const number = value => value == null ? '—' : value.toLocaleString('en-KE')
export default function PrimeRoutinePublishing({ settings, runs, articles, publicationError, logError, checkedAt, onSettings }) {
 const state=summarizeRoutinePublishing({settings,runs,articles,publicationError,logError,checkedAt})
 return <section aria-label="Routine newsroom publishing" className="prime-routine">
   <header className="prime-routine-heading">
    <div><h3>Routine publishing</h3><div className="prime-routine-subtitle">{settings ? (state.mode==='automatic'?'Automatic publication · system authorization':state.mode==='manual'?'Human approval · editorial review':'Publishing mode unavailable') : 'Loading newsroom configuration'}</div></div>
    <button type="button" className="admin-button admin-light" onClick={onSettings}>Settings</button>
   </header>
   <div className="prime-routine-grid">
    <div className="prime-routine-metric"><span>Published articles</span><strong>{number(state.published)}</strong><small>{checkedAt ? 'Editorial queue · '+time(checkedAt) : 'Awaiting publication records'}</small></div>
    <div className="prime-routine-metric"><span>Scheduled to publish</span><strong>{number(state.scheduled)}</strong><small>{state.overdue ? state.overdue+' overdue' : checkedAt ? (state.scheduled ? 'Waiting for due-publication service' : 'No outstanding scheduled articles') : 'Awaiting records'}</small></div>
    {state.mode === 'manual' && <div className="prime-routine-metric"><span>Awaiting editorial review</span><strong>{number(state.awaitingReview)}</strong><small>Human approval required</small></div>}
    <div className="prime-routine-metric"><span>Collection</span><strong>{settings ? (settings.automation_enabled ? 'On' : 'Off') : '—'}</strong><small>{settings?.fetch_interval_minutes ? 'Every '+settings.fetch_interval_minutes+' min' : 'No interval recorded'}</small></div>
    <div className="prime-routine-metric"><span>Editorial processing</span><strong className={'routine-tone-'+state.tone}>{state.status}</strong><small>{settings ? 'Every '+state.interval+' min · '+time(state.last?.created_at) : 'Waiting for configuration'}</small></div>
   </div>
   {state.last && <div className="prime-routine-cycle" aria-label="Latest editorial run">
     <span><b>{number(state.researched)}</b> research ready</span>
     <span><b>{number(state.researchHeld)}</b> evidence held</span>
     <span><b>{number(state.pending)}</b> writing</span>
     <span><b>{number(state.drafted)}</b> drafted</span>
     <span><b>{number(state.authorized)}</b> scheduled</span>
     <span className={state.errors?'routine-tone-error':''}><b>{number(state.errors)}</b> errors</span>
   </div>}
   {state.latest && <div className="prime-routine-latest"><div><span>Latest publication</span><strong>{state.latest.title}</strong><small>{time(state.latest.published_at)} EAT</small></div>{state.latest.id && <a className="admin-button admin-light" href={articlePath(state.latest)} target="_blank" rel="noopener noreferrer">View article</a>}</div>}
   {publicationError && <p role="status" className="prime-routine-warning">Publication records unavailable: {publicationError}</p>}
   {logError && <p role="status" className="prime-routine-warning">Execution history unavailable: {logError}</p>}
 </section>
}
