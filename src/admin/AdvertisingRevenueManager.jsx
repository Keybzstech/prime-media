import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import { AD_REVENUE_CURRENCIES, calculateRevenueByCurrency, getContractStatus, isArticlePublished, sumContractPayments } from '../lib/advertisingRevenue.mjs'
import './AdvertisingRevenueManager.css'

const EMPTY_ADVERTISER = {
  company_name: '', contact_name: '', contact_email: '', contact_phone: '',
  website_url: '', notes: '', status: 'active'
}
const EMPTY_CONTRACT = {
  advertiser_id: '', ad_id: '', contracted_amount: '', currency: 'KES',
  billing_status: 'quoted', invoice_reference: '', invoice_date: '', due_date: '', notes: ''
}
const EMPTY_PAYMENT = {
  contract_id: '', amount: '', payment_date: new Date().toISOString().slice(0, 10),
  payment_reference: '', notes: ''
}
const EMPTY_DISCLOSURE = {
  article_id: '', advertiser_id: '', sponsor_name: '',
  disclosure_text: 'This article is sponsored content.', status: 'draft'
}
const CURRENCIES = AD_REVENUE_CURRENCIES

const formatMoney = (amount, currency = 'KES') => new Intl.NumberFormat('en-KE', {
  style: 'currency', currency, maximumFractionDigits: 2
}).format(Number(amount || 0))

function csvCell(value) {
  let text = String(value ?? '')
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`
  return `"${text.replaceAll('"', '""')}"`
}

function saveCsv(rows, filename) {
  const blob = new Blob(['\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n')], {
    type: 'text/csv;charset=utf-8'
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

function articleTitle(article) {
  return article?.title || article?.headline || article?.seo_title || article?.slug || `Article ${String(article?.id || '').slice(0, 8)}`
}

const contractPaymentTotal = sumContractPayments
const contractStatus = getContractStatus
const articleIsPublished = isArticlePublished


export default function AdvertisingRevenueManager() {
  const [advertisers, setAdvertisers] = useState([])
  const [ads, setAds] = useState([])
  const [articles, setArticles] = useState([])
  const [contracts, setContracts] = useState([])
  const [payments, setPayments] = useState([])
  const [disclosures, setDisclosures] = useState([])
  const [advertiserForm, setAdvertiserForm] = useState(EMPTY_ADVERTISER)
  const [contractForm, setContractForm] = useState(EMPTY_CONTRACT)
  const [paymentForm, setPaymentForm] = useState(EMPTY_PAYMENT)
  const [disclosureForm, setDisclosureForm] = useState(EMPTY_DISCLOSURE)
  const [editingAdvertiser, setEditingAdvertiser] = useState('')
  const [editingContract, setEditingContract] = useState('')
  const [editingDisclosure, setEditingDisclosure] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [messageType, setMessageType] = useState('info')
  const [selectedPaymentContract, setSelectedPaymentContract] = useState('')

  const load = useCallback(async () => {
    if (!supabase) {
      setMessage('Supabase is not configured. Connect the project before managing advertising revenue.')
      setMessageType('error')
      setLoading(false)
      return
    }
    setLoading(true)
    const results = await Promise.all([
      supabase.from('advertisers').select('*').order('company_name', { ascending: true }),
      supabase.from('ads').select('id,title,placement,is_active,created_at').order('created_at', { ascending: false }),
      supabase.from('articles').select('*').order('created_at', { ascending: false }).limit(500),
      supabase.from('ad_campaign_contracts').select('*').order('created_at', { ascending: false }),
      supabase.from('ad_revenue_payments').select('*').order('payment_date', { ascending: false }),
      supabase.from('sponsored_story_disclosures').select('*').order('updated_at', { ascending: false })
    ])
    const failed = results.find(result => result.error)
    if (failed) {
      setMessage(failed.error.message || 'Could not load advertising revenue records. Apply the advertising revenue migration first.')
      setMessageType('error')
    } else {
      setAdvertisers(results[0].data || [])
      setAds(results[1].data || [])
      setArticles(results[2].data || [])
      setContracts(results[3].data || [])
      setPayments(results[4].data || [])
      setDisclosures(results[5].data || [])
      setMessage('')
    }
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  const advertiserById = useMemo(() => new Map(advertisers.map(item => [item.id, item])), [advertisers])
  const adById = useMemo(() => new Map(ads.map(item => [item.id, item])), [ads])
  const articleById = useMemo(() => new Map(articles.map(item => [item.id, item])), [articles])
  const contractRows = useMemo(() => contracts.map(contract => {
    const paid = contractPaymentTotal(contract.id, payments)
    const amount = Number(contract.contracted_amount || 0)
    return {
      ...contract,
      paid,
      outstanding: Math.max(0, amount - paid),
      statusLabel: contractStatus(contract, paid),
      advertiser: advertiserById.get(contract.advertiser_id),
      ad: adById.get(contract.ad_id)
    }
  }), [contracts, payments, advertiserById, adById])

  const revenue = useMemo(() => calculateRevenueByCurrency(contracts, payments), [contracts, payments])

  function notify(text, type = 'success') {
    setMessage(text)
    setMessageType(type)
  }

  async function saveAdvertiser(event) {
    event.preventDefault()
    if (!supabase || saving) return
    setSaving(true)
    const payload = {
      ...advertiserForm,
      company_name: advertiserForm.company_name.trim(),
      contact_name: advertiserForm.contact_name.trim(),
      contact_email: advertiserForm.contact_email.trim().toLowerCase(),
      contact_phone: advertiserForm.contact_phone.trim(),
      website_url: advertiserForm.website_url.trim() || null,
      notes: advertiserForm.notes.trim()
    }
    const result = editingAdvertiser
      ? await supabase.from('advertisers').update(payload).eq('id', editingAdvertiser)
      : await supabase.from('advertisers').insert(payload)
    if (result.error) notify(result.error.message, 'error')
    else {
      notify(editingAdvertiser ? 'Advertiser profile updated.' : 'Advertiser profile created.')
      setAdvertiserForm(EMPTY_ADVERTISER)
      setEditingAdvertiser('')
      await load()
    }
    setSaving(false)
  }

  async function archiveAdvertiser(advertiser) {
    if (!window.confirm(`Archive ${advertiser.company_name}? Existing campaign records will be retained.`)) return
    const { error } = await supabase.from('advertisers').update({ status: 'archived' }).eq('id', advertiser.id)
    if (error) notify(error.message, 'error')
    else { notify('Advertiser archived.'); await load() }
  }

  async function saveContract(event) {
    event.preventDefault()
    if (!supabase || saving) return
    const amount = Number(contractForm.contracted_amount)
    if (!Number.isFinite(amount) || amount <= 0) {
      notify('Enter a contract value greater than zero.', 'error')
      return
    }
    const existing = editingContract ? contractRows.find(row => row.id === editingContract) : null
    const alreadyPaid = existing?.paid || 0
    if (amount < alreadyPaid) {
      notify('The contract value cannot be lower than payments already recorded.', 'error')
      return
    }
    if (contractForm.billing_status === 'cancelled' && alreadyPaid > 0) {
      notify('A contract with recorded payments cannot be cancelled. Reconcile its payment ledger first.', 'error')
      return
    }
    setSaving(true)
    const payload = {
      ...contractForm,
      contracted_amount: amount,
      invoice_date: contractForm.invoice_date || null,
      due_date: contractForm.due_date || null,
      invoice_reference: contractForm.invoice_reference.trim(),
      notes: contractForm.notes.trim()
    }
    const result = editingContract
      ? await supabase.from('ad_campaign_contracts').update(payload).eq('id', editingContract)
      : await supabase.from('ad_campaign_contracts').insert(payload)
    if (result.error) notify(result.error.message, 'error')
    else {
      notify(editingContract ? 'Campaign booking updated.' : 'Campaign booking recorded.')
      setContractForm(EMPTY_CONTRACT)
      setEditingContract('')
      await load()
    }
    setSaving(false)
  }

  async function recordPayment(event) {
    event.preventDefault()
    if (!supabase || saving) return
    const contract = contractRows.find(row => row.id === paymentForm.contract_id)
    const amount = Number(paymentForm.amount)
    if (!contract) {
      notify('Select an advertising contract.', 'error')
      return
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > contract.outstanding) {
      notify(`Enter a payment greater than zero and no more than ${formatMoney(contract.outstanding, contract.currency)} outstanding.`, 'error')
      return
    }
    setSaving(true)
    const result = await supabase.from('ad_revenue_payments').insert({
      contract_id: contract.id,
      amount,
      currency: contract.currency,
      payment_date: paymentForm.payment_date,
      payment_reference: paymentForm.payment_reference.trim(),
      notes: paymentForm.notes.trim()
    })
    if (result.error) notify(result.error.message, 'error')
    else {
      notify(`Payment of ${formatMoney(amount, contract.currency)} recorded.`)
      setPaymentForm(EMPTY_PAYMENT)
      setSelectedPaymentContract('')
      await load()
    }
    setSaving(false)
  }

  async function saveDisclosure(event) {
    event.preventDefault()
    if (!supabase || saving) return
    const article = articleById.get(disclosureForm.article_id)
    const advertiser = advertiserById.get(disclosureForm.advertiser_id)
    if (!article || !advertiser) {
      notify('Select an article and advertiser.', 'error')
      return
    }
    if (disclosureForm.status === 'published' && !articleIsPublished(article)) {
      notify('Publish the article in the newsroom before publishing its sponsored-content disclosure.', 'error')
      return
    }
    setSaving(true)
    const payload = {
      ...disclosureForm,
      sponsor_name: disclosureForm.sponsor_name.trim() || advertiser.company_name,
      disclosure_text: disclosureForm.disclosure_text.trim(),
      published_at: disclosureForm.status === 'published' ? new Date().toISOString() : null,
      approved_by: disclosureForm.status === 'published' ? (await supabase.auth.getUser()).data?.user?.id || null : null
    }
    const result = editingDisclosure
      ? await supabase.from('sponsored_story_disclosures').update(payload).eq('id', editingDisclosure)
      : await supabase.from('sponsored_story_disclosures').insert(payload)
    if (result.error) notify(result.error.message, 'error')
    else {
      notify(editingDisclosure ? 'Sponsored-story disclosure updated.' : 'Sponsored-story disclosure saved.')
      setDisclosureForm(EMPTY_DISCLOSURE)
      setEditingDisclosure('')
      await load()
    }
    setSaving(false)
  }

  function editAdvertiser(item) {
    setEditingAdvertiser(item.id)
    setAdvertiserForm({
      company_name: item.company_name || '', contact_name: item.contact_name || '',
      contact_email: item.contact_email || '', contact_phone: item.contact_phone || '',
      website_url: item.website_url || '', notes: item.notes || '', status: item.status || 'active'
    })
  }

  function editContract(item) {
    setEditingContract(item.id)
    setContractForm({
      advertiser_id: item.advertiser_id, ad_id: item.ad_id,
      contracted_amount: String(item.contracted_amount || ''), currency: item.currency || 'KES',
      billing_status: item.billing_status || 'quoted', invoice_reference: item.invoice_reference || '',
      invoice_date: item.invoice_date || '', due_date: item.due_date || '', notes: item.notes || ''
    })
  }

  function editDisclosure(item) {
    setEditingDisclosure(item.id)
    setDisclosureForm({
      article_id: item.article_id, advertiser_id: item.advertiser_id,
      sponsor_name: item.sponsor_name || '', disclosure_text: item.disclosure_text || '',
      status: item.status || 'draft'
    })
  }

  function exportRevenue() {
    const rows = [
      ['Campaign', 'Advertiser', 'Currency', 'Contracted', 'Received', 'Outstanding', 'Billing status', 'Invoice reference', 'Due date'],
      ...contractRows.map(row => [
        row.ad?.title || row.ad_id, row.advertiser?.company_name || '', row.currency,
        row.contracted_amount, row.paid, row.outstanding, row.statusLabel,
        row.invoice_reference, row.due_date
      ])
    ]
    saveCsv(rows, `prime-media-advertising-revenue-${new Date().toISOString().slice(0, 10)}.csv`)
  }

  const activeAdvertisers = advertisers.filter(item => item.status === 'active')
  const eligibleArticles = articles.filter(articleIsPublished)
  const availableAds = ads.filter(ad => !contracts.some(contract => contract.ad_id === ad.id && contract.id !== editingContract))

  return (
    <div className="prime-ad-revenue">
      <div className="admin-section-heading admin-page-heading">
        <div>
          <p className="admin-eyebrow">PRIME MEDIA · COMMERCIAL OPERATIONS</p>
          <h2>Revenue & advertiser management</h2>
          <p>Maintain advertiser accounts, campaign bookings, payments and sponsored-story disclosures.</p>
        </div>
        <button type="button" className="admin-button admin-light" onClick={load} disabled={loading}>Refresh records</button>
      </div>

      {message && <p className={`prime-ad-revenue-message is-${messageType}`} role="status">{message}</p>}

      <section className="prime-ad-revenue-kpis">
        {CURRENCIES.map(currency => revenue[currency]?.contracted > 0 || revenue[currency]?.received > 0 ? (
          <article className="prime-ad-revenue-kpi" key={currency}>
            <span>{currency} · contracted</span><strong>{formatMoney(revenue[currency].contracted, currency)}</strong>
            <small>{formatMoney(revenue[currency].received, currency)} received · {formatMoney(revenue[currency].outstanding, currency)} outstanding</small>
          </article>
        ) : null)}
        <article className="prime-ad-revenue-kpi">
          <span>Advertiser accounts</span><strong>{advertisers.length.toLocaleString()}</strong>
          <small>{activeAdvertisers.length} active · {advertisers.length - activeAdvertisers.length} archived</small>
        </article>
        <article className="prime-ad-revenue-kpi">
          <span>Campaign bookings</span><strong>{contracts.length.toLocaleString()}</strong>
          <small>{contractRows.filter(row => row.statusLabel === 'overdue').length} overdue invoices</small>
        </article>
      </section>

      <section className="admin-panel prime-ad-revenue-panel">
        <div className="prime-ad-revenue-heading"><div><h3>Advertiser accounts</h3><p>Keep company and billing contact details in one private directory.</p></div></div>
        <form className="prime-ad-revenue-form" onSubmit={saveAdvertiser}>
          <label>Company / advertiser name<input className="admin-input" value={advertiserForm.company_name} onChange={event => setAdvertiserForm({ ...advertiserForm, company_name: event.target.value })} maxLength={180} required /></label>
          <label>Contact person<input className="admin-input" value={advertiserForm.contact_name} onChange={event => setAdvertiserForm({ ...advertiserForm, contact_name: event.target.value })} maxLength={120} /></label>
          <label>Email<input className="admin-input" type="email" value={advertiserForm.contact_email} onChange={event => setAdvertiserForm({ ...advertiserForm, contact_email: event.target.value })} maxLength={254} /></label>
          <label>Phone<input className="admin-input" type="tel" value={advertiserForm.contact_phone} onChange={event => setAdvertiserForm({ ...advertiserForm, contact_phone: event.target.value })} maxLength={50} /></label>
          <label>Website<input className="admin-input" type="url" placeholder="https://example.com" value={advertiserForm.website_url} onChange={event => setAdvertiserForm({ ...advertiserForm, website_url: event.target.value })} /></label>
          <label>Account status<select className="admin-input" value={advertiserForm.status} onChange={event => setAdvertiserForm({ ...advertiserForm, status: event.target.value })}><option value="active">Active</option><option value="archived">Archived</option></select></label>
          <label className="prime-ad-revenue-wide">Notes<textarea className="admin-input" rows={2} value={advertiserForm.notes} onChange={event => setAdvertiserForm({ ...advertiserForm, notes: event.target.value })} maxLength={3000} /></label>
          <div className="prime-ad-revenue-actions prime-ad-revenue-wide">
            <button className="admin-button admin-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : editingAdvertiser ? 'Update advertiser' : 'Add advertiser'}</button>
            {editingAdvertiser && <button className="admin-button admin-light" type="button" onClick={() => { setEditingAdvertiser(''); setAdvertiserForm(EMPTY_ADVERTISER) }}>Cancel edit</button>}
          </div>
        </form>
        <div className="prime-ad-revenue-table-wrap">
          <table className="prime-ad-revenue-table">
            <thead><tr><th>Advertiser</th><th>Contact</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>{advertisers.map(item => (
              <tr key={item.id}>
                <td><strong>{item.company_name}</strong>{item.website_url && <small>{item.website_url}</small>}</td>
                <td>{item.contact_name || '—'}<small>{item.contact_email || item.contact_phone || ''}</small></td>
                <td><span className={`prime-ad-revenue-status is-${item.status}`}>{item.status}</span></td>
                <td><div className="prime-ad-revenue-row-actions"><button type="button" onClick={() => editAdvertiser(item)}>Edit</button>{item.status === 'active' && <button type="button" onClick={() => archiveAdvertiser(item)}>Archive</button>}</div></td>
              </tr>
            ))}{advertisers.length === 0 && <tr><td colSpan={4}>No advertiser accounts yet.</td></tr>}</tbody>
          </table>
        </div>
      </section>

      <section className="admin-panel prime-ad-revenue-panel">
        <div className="prime-ad-revenue-heading"><div><h3>Campaign bookings & invoices</h3><p>Connect a live advertising campaign to an agreed commercial value and invoice record.</p></div><button type="button" className="admin-button admin-light" onClick={exportRevenue} disabled={!contracts.length}>Export revenue CSV</button></div>
        <form className="prime-ad-revenue-form" onSubmit={saveContract}>
          <label>Advertiser<select className="admin-input" value={contractForm.advertiser_id} onChange={event => setContractForm({ ...contractForm, advertiser_id: event.target.value })} required><option value="">Choose advertiser</option>{activeAdvertisers.map(item => <option key={item.id} value={item.id}>{item.company_name}</option>)}</select></label>
          <label>Advertising campaign<select className="admin-input" value={contractForm.ad_id} onChange={event => setContractForm({ ...contractForm, ad_id: event.target.value })} required><option value="">Choose campaign</option>{availableAds.map(item => <option key={item.id} value={item.id}>{item.title || 'Untitled'} · {item.placement || 'placement not set'}</option>)}</select></label>
          <label>Contract value<input className="admin-input" type="number" min="0.01" step="0.01" value={contractForm.contracted_amount} onChange={event => setContractForm({ ...contractForm, contracted_amount: event.target.value })} required /></label>
          <label>Currency<select className="admin-input" value={contractForm.currency} onChange={event => setContractForm({ ...contractForm, currency: event.target.value })}>{CURRENCIES.map(value => <option key={value}>{value}</option>)}</select></label>
          <label>Billing stage<select className="admin-input" value={contractForm.billing_status} onChange={event => setContractForm({ ...contractForm, billing_status: event.target.value })}><option value="quoted">Quoted</option><option value="invoiced">Invoiced</option><option value="cancelled">Cancelled</option></select></label>
          <label>Invoice reference<input className="admin-input" value={contractForm.invoice_reference} onChange={event => setContractForm({ ...contractForm, invoice_reference: event.target.value })} maxLength={120} /></label>
          <label>Invoice date<input className="admin-input" type="date" value={contractForm.invoice_date} onChange={event => setContractForm({ ...contractForm, invoice_date: event.target.value })} /></label>
          <label>Due date<input className="admin-input" type="date" min={contractForm.invoice_date || undefined} value={contractForm.due_date} onChange={event => setContractForm({ ...contractForm, due_date: event.target.value })} /></label>
          <label className="prime-ad-revenue-wide">Commercial notes<textarea className="admin-input" rows={2} value={contractForm.notes} onChange={event => setContractForm({ ...contractForm, notes: event.target.value })} maxLength={3000} /></label>
          <div className="prime-ad-revenue-actions prime-ad-revenue-wide">
            <button className="admin-button admin-primary" type="submit" disabled={saving || !activeAdvertisers.length || !ads.length}>{saving ? 'Saving…' : editingContract ? 'Update booking' : 'Record campaign booking'}</button>
            {editingContract && <button className="admin-button admin-light" type="button" onClick={() => { setEditingContract(''); setContractForm(EMPTY_CONTRACT) }}>Cancel edit</button>}
          </div>
        </form>
        <div className="prime-ad-revenue-table-wrap">
          <table className="prime-ad-revenue-table">
            <thead><tr><th>Campaign / advertiser</th><th>Contract</th><th>Received</th><th>Outstanding</th><th>Invoice / due</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>{contractRows.map(row => (
              <tr key={row.id}>
                <td><strong>{row.ad?.title || 'Campaign not found'}</strong><small>{row.advertiser?.company_name || 'Advertiser not found'}</small></td>
                <td>{formatMoney(row.contracted_amount, row.currency)}</td>
                <td>{formatMoney(row.paid, row.currency)}</td>
                <td>{formatMoney(row.outstanding, row.currency)}</td>
                <td>{row.invoice_reference || 'No invoice'}<small>{row.due_date ? `Due ${row.due_date}` : 'No due date'}</small></td>
                <td><span className={`prime-ad-revenue-status is-${row.statusLabel}`}>{row.statusLabel}</span></td>
                <td><div className="prime-ad-revenue-row-actions"><button type="button" onClick={() => editContract(row)}>Edit</button><button type="button" onClick={() => { setPaymentForm({ ...EMPTY_PAYMENT, contract_id: row.id }); setSelectedPaymentContract(row.id) }} disabled={row.outstanding <= 0 || row.statusLabel === 'cancelled'}>Record payment</button></div></td>
              </tr>
            ))}{contractRows.length === 0 && <tr><td colSpan={7}>No commercial bookings yet.</td></tr>}</tbody>
          </table>
        </div>
        {(selectedPaymentContract || paymentForm.contract_id) && (
          <form className="prime-ad-revenue-payment-form" onSubmit={recordPayment}>
            <div><strong>Record advertiser payment</strong><p>Payment entries are retained as a ledger and cannot exceed the remaining contract balance.</p></div>
            <label>Contract<select className="admin-input" value={paymentForm.contract_id} onChange={event => setPaymentForm({ ...paymentForm, contract_id: event.target.value })}><option value="">Choose contract</option>{contractRows.filter(row => row.outstanding > 0).map(row => <option key={row.id} value={row.id}>{row.ad?.title || 'Campaign'} · {row.advertiser?.company_name || 'Advertiser'} · {formatMoney(row.outstanding, row.currency)} outstanding</option>)}</select></label>
            <label>Amount<input className="admin-input" type="number" min="0.01" step="0.01" value={paymentForm.amount} onChange={event => setPaymentForm({ ...paymentForm, amount: event.target.value })} required /></label>
            <label>Payment date<input className="admin-input" type="date" value={paymentForm.payment_date} onChange={event => setPaymentForm({ ...paymentForm, payment_date: event.target.value })} required /></label>
            <label>Receipt / reference<input className="admin-input" value={paymentForm.payment_reference} onChange={event => setPaymentForm({ ...paymentForm, payment_reference: event.target.value })} maxLength={120} /></label>
            <label className="prime-ad-revenue-wide">Notes<textarea className="admin-input" rows={2} value={paymentForm.notes} onChange={event => setPaymentForm({ ...paymentForm, notes: event.target.value })} maxLength={2000} /></label>
            <div className="prime-ad-revenue-actions prime-ad-revenue-wide"><button className="admin-button admin-primary" type="submit" disabled={saving}>{saving ? 'Recording…' : 'Save payment'}</button><button className="admin-button admin-light" type="button" onClick={() => { setSelectedPaymentContract(''); setPaymentForm(EMPTY_PAYMENT) }}>Cancel</button></div>
          </form>
        )}
      </section>

      <section className="admin-panel prime-ad-revenue-panel">
        <div className="prime-ad-revenue-heading">
          <div><h3>Payment ledger</h3><p>Recorded receipts with campaign, advertiser and reference details.</p></div>
          <button type="button" className="admin-button admin-light" onClick={() => saveCsv([
            ['Payment date', 'Campaign', 'Advertiser', 'Amount', 'Currency', 'Receipt reference', 'Notes'],
            ...payments.map(payment => {
              const contract = contractRows.find(row => row.id === payment.contract_id)
              return [
                payment.payment_date, contract?.ad?.title || contract?.ad_id || '',
                contract?.advertiser?.company_name || '', payment.amount, payment.currency,
                payment.payment_reference, payment.notes
              ]
            })
          ], `prime-media-advertising-payments-${new Date().toISOString().slice(0, 10)}.csv`)} disabled={!payments.length}>Export payments CSV</button>
        </div>
        <div className="prime-ad-revenue-table-wrap">
          <table className="prime-ad-revenue-table">
            <thead><tr><th>Payment date</th><th>Campaign / advertiser</th><th>Amount</th><th>Receipt reference</th><th>Notes</th></tr></thead>
            <tbody>{payments.map(payment => {
              const contract = contractRows.find(row => row.id === payment.contract_id)
              return (
                <tr key={payment.id}>
                  <td>{payment.payment_date}</td>
                  <td><strong>{contract?.ad?.title || 'Campaign not found'}</strong><small>{contract?.advertiser?.company_name || 'Advertiser not found'}</small></td>
                  <td>{formatMoney(payment.amount, payment.currency)}</td>
                  <td>{payment.payment_reference || '—'}</td>
                  <td>{payment.notes || '—'}</td>
                </tr>
              )
            })}{payments.length === 0 && <tr><td colSpan={5}>No payments have been recorded.</td></tr>}</tbody>
          </table>
        </div>
      </section>

      <section className="admin-panel prime-ad-revenue-panel">
        <div className="prime-ad-revenue-heading"><div><h3>Sponsored-story disclosures</h3><p>Label paid editorial content clearly and consistently on the public article page.</p></div></div>
        <form className="prime-ad-revenue-form" onSubmit={saveDisclosure}>
          <label className="prime-ad-revenue-wide">Published article<select className="admin-input" value={disclosureForm.article_id} onChange={event => setDisclosureForm({ ...disclosureForm, article_id: event.target.value })} required><option value="">Choose a published article</option>{eligibleArticles.map(article => <option key={article.id} value={article.id}>{articleTitle(article)}</option>)}</select></label>
          <label>Advertiser<select className="admin-input" value={disclosureForm.advertiser_id} onChange={event => {
            const advertiser = advertiserById.get(event.target.value)
            setDisclosureForm({ ...disclosureForm, advertiser_id: event.target.value, sponsor_name: disclosureForm.sponsor_name || advertiser?.company_name || '' })
          }} required><option value="">Choose advertiser</option>{activeAdvertisers.map(item => <option key={item.id} value={item.id}>{item.company_name}</option>)}</select></label>
          <label>Sponsor display name<input className="admin-input" value={disclosureForm.sponsor_name} onChange={event => setDisclosureForm({ ...disclosureForm, sponsor_name: event.target.value })} maxLength={180} /></label>
          <label>Disclosure status<select className="admin-input" value={disclosureForm.status} onChange={event => setDisclosureForm({ ...disclosureForm, status: event.target.value })}><option value="draft">Draft / not public</option><option value="published">Publish disclosure</option><option value="paused">Pause disclosure</option></select></label>
          <label className="prime-ad-revenue-wide">Disclosure text<textarea className="admin-input" rows={2} value={disclosureForm.disclosure_text} onChange={event => setDisclosureForm({ ...disclosureForm, disclosure_text: event.target.value })} minLength={10} maxLength={500} required /></label>
          <div className="prime-ad-revenue-actions prime-ad-revenue-wide"><button className="admin-button admin-primary" type="submit" disabled={saving || !eligibleArticles.length || !activeAdvertisers.length}>{saving ? 'Saving…' : editingDisclosure ? 'Update disclosure' : 'Save disclosure'}</button>{editingDisclosure && <button className="admin-button admin-light" type="button" onClick={() => { setEditingDisclosure(''); setDisclosureForm(EMPTY_DISCLOSURE) }}>Cancel edit</button>}</div>
        </form>
        <div className="prime-ad-revenue-table-wrap">
          <table className="prime-ad-revenue-table">
            <thead><tr><th>Article</th><th>Advertiser</th><th>Disclosure</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>{disclosures.map(item => (
              <tr key={item.id}>
                <td><strong>{articleById.has(item.article_id) ? articleTitle(articleById.get(item.article_id)) : 'Article not found'}</strong></td>
                <td>{item.sponsor_name}</td><td>{item.disclosure_text}</td>
                <td><span className={`prime-ad-revenue-status is-${item.status}`}>{item.status}</span></td>
                <td><div className="prime-ad-revenue-row-actions"><button type="button" onClick={() => editDisclosure(item)}>Edit</button><button type="button" onClick={async () => {
                  if (!window.confirm('Delete this sponsored-story disclosure?')) return
                  const { error } = await supabase.from('sponsored_story_disclosures').delete().eq('id', item.id)
                  if (error) notify(error.message, 'error')
                  else { notify('Sponsored-story disclosure deleted.'); await load() }
                }}>Delete</button></div></td>
              </tr>
            ))}{disclosures.length === 0 && <tr><td colSpan={5}>No sponsored-story disclosures yet.</td></tr>}</tbody>
          </table>
        </div>
      </section>

      <aside className="prime-ad-revenue-security">
        <strong>Revenue reporting note</strong>
        <p>Contracted value, cash received and outstanding balances are calculated from the commercial records and payment ledger. They are not automatically reconciled to a bank, mobile-money provider or accounting system. Record payments only after verifying receipt. Campaign performance analytics remain in the Advertising section.</p>
      </aside>
      {loading && <p className="prime-ad-revenue-loading" role="status">Loading commercial records…</p>}
    </div>
  )
}
