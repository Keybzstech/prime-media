import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'

export default function PrimeTaskDesk({ isAdmin = false, role = '', currentUserId = '', articles = [] }) {
  const [tasks, setTasks] = useState([])
  const [staff, setStaff] = useState([])
  const [access, setAccess] = useState(null)
  const [article, setArticle] = useState('')
  const [assignee, setAssignee] = useState('')
  const [responsibility, setResponsibility] = useState('writing')
  const [instruction, setInstruction] = useState('')
  const [due, setDue] = useState('')
  const [allow, setAllow] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notes, setNotes] = useState({})

  const canAssign = isAdmin || access?.can_assign_tasks === true

  const load = useCallback(async () => {
    setError('')
    const [taskResult, accessResult] = await Promise.all([
      supabase.from('prime_newsroom_tasks').select('*').order('created_at', { ascending: false }),
      supabase.rpc('prime_newsroom_my_access')
    ])
    if (taskResult.error) {
      setError(taskResult.error.message)
      return
    }
    setTasks(taskResult.data || [])
    const nextAccess = accessResult.error ? { role, can_assign_tasks: isAdmin } : (accessResult.data || {})
    setAccess(nextAccess)
    if (isAdmin || nextAccess.can_assign_tasks === true) {
      const staffResult = await supabase.rpc('prime_newsroom_assignable_staff_list')
      if (staffResult.error) setError(staffResult.error.message)
      else setStaff(staffResult.data || [])
    } else {
      setStaff([])
    }
  }, [isAdmin, role])

  useEffect(() => { load() }, [load])

  async function assign(event) {
    event.preventDefault()
    if (!canAssign || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await supabase.rpc('prime_assign_task', {
        p_article_id: article,
        p_assignee: assignee,
        p_responsibility: responsibility,
        p_instruction: instruction,
        p_due_at: due ? new Date(due).toISOString() : null,
        p_can_update: allow
      })
      if (result.error) throw result.error
      setInstruction('')
      setArticle('')
      setAssignee('')
      setDue('')
      await load()
    } catch (caught) {
      setError(caught.message || 'Could not assign the task.')
    } finally {
      setBusy(false)
    }
  }

  async function update(task, status) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await supabase.rpc('prime_update_task', {
        p_id: task.id,
        p_status: status,
        p_note: notes[task.id] ?? task.progress_note
      })
      if (result.error) throw result.error
      await load()
    } catch (caught) {
      setError(caught.message || 'Could not update task progress.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="admin-panel prime-claim-panel">
      <div className="admin-panel-heading">
        <div>
          <h3>Staff assignment desk</h3>
          <p>Assign article-specific work and follow progress. Assignments do not grant article editing, approval or publishing rights.</p>
        </div>
        <button type="button" className="admin-button" onClick={load} disabled={busy}>Refresh</button>
      </div>

      {error && <p role="alert">{error}</p>}

      {canAssign && (
        <form onSubmit={assign} style={{ display: 'grid', gap: 10, marginBottom: 22 }}>
          <label>Article
            <select required value={article} onChange={event => setArticle(event.target.value)}>
              <option value="">Select an article</option>
              {articles.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select>
          </label>
          <label>Assign to
            <select required value={assignee} onChange={event => setAssignee(event.target.value)}>
              <option value="">Select staff</option>
              {staff.filter(person => person.role !== 'admin').map(person => (
                <option key={person.user_id} value={person.user_id}>{person.email || person.user_id} · {person.role}</option>
              ))}
            </select>
          </label>
          <label>Responsibility
            <select value={responsibility} onChange={event => setResponsibility(event.target.value)}>
              {['research', 'writing', 'editing', 'review', 'media', 'seo'].map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label>Instructions
            <textarea maxLength={4000} value={instruction} onChange={event => setInstruction(event.target.value)} />
          </label>
          <label>Due date
            <input type="datetime-local" value={due} onChange={event => setDue(event.target.value)} />
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input type="checkbox" checked={allow} onChange={event => setAllow(event.target.checked)} />
            Assignee may update task progress
          </label>
          <button className="admin-button admin-primary" disabled={busy || !article || !assignee}>
            {busy ? 'Saving…' : 'Assign task'}
          </button>
        </form>
      )}

      {tasks.map(task => {
        const assignedByMe = task.assigned_by === currentUserId
        const canUpdate = isAdmin || assignedByMe || (task.assignee === currentUserId && task.can_update_progress)
        const canCancel = isAdmin || assignedByMe
        const articleTitle = articles.find(item => String(item.id) === String(task.article_id))?.title || task.article_id
        const assigneeEmail = staff.find(person => person.user_id === task.assignee)?.email || task.assignee
        return (
          <article key={task.id} style={{ borderTop: '1px solid #ddd', padding: '14px 0' }}>
            <strong>{articleTitle}</strong>
            <p>{task.responsibility} · {task.status} · {assigneeEmail}</p>
            {task.instruction && <p>{task.instruction}</p>}
            <p>Due: {task.due_at ? new Date(task.due_at).toLocaleString() : 'Not set'}</p>
            {task.status !== 'cancelled' && canUpdate && (
              <>
                <textarea
                  aria-label="Task progress note"
                  maxLength={4000}
                  value={notes[task.id] ?? task.progress_note}
                  onChange={event => setNotes(previous => ({ ...previous, [task.id]: event.target.value }))}
                />
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                  {['assigned', 'working', 'completed', ...(canCancel ? ['cancelled'] : [])].map(status => (
                    <button type="button" className="admin-button" key={status} disabled={busy} onClick={() => update(task, status)}>
                      {status === task.status ? 'Save progress' : status}
                    </button>
                  ))}
                </div>
              </>
            )}
          </article>
        )
      })}
      {!tasks.length && !error && <p>No assignments yet.</p>}
    </section>
  )
}
