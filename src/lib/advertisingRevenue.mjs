export const AD_REVENUE_CURRENCIES = ['KES', 'USD', 'GBP', 'EUR']

export function isArticlePublished(article = {}) {
  const status = String(article.status || article.publication_status || '').toLowerCase()
  return Boolean(
    article.is_published === true ||
    article.published === true ||
    article.published_at ||
    article.date_published ||
    article.datePublished ||
    ['published', 'live', 'public'].includes(status)
  )
}

export function sumContractPayments(contractId, payments = []) {
  return (Array.isArray(payments) ? payments : [])
    .filter(payment => payment.contract_id === contractId)
    .reduce((total, payment) => total + Number(payment.amount || 0), 0)
}

function nairobiCalendarDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date())
  const get = type => parts.find(part => part.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function getContractStatus(contract, paid = 0, today = nairobiCalendarDate()) {
  if (contract?.billing_status === 'cancelled') return 'cancelled'
  const amount = Number(contract?.contracted_amount || 0)
  if (amount > 0 && paid >= amount) return 'paid'
  if (paid > 0) return contract?.due_date && contract.due_date < today ? 'part-paid-overdue' : 'part-paid'
  if (contract?.due_date && contract.due_date < today) return 'overdue'
  return contract?.billing_status || 'quoted'
}

export function calculateRevenueByCurrency(contracts = [], payments = []) {
  const totals = Object.fromEntries(AD_REVENUE_CURRENCIES.map(currency => [currency, {
    contracted: 0, received: 0, outstanding: 0
  }]))
  for (const contract of contracts || []) {
    if (contract.billing_status === 'cancelled' || !totals[contract.currency]) continue
    const paid = sumContractPayments(contract.id, payments)
    const amount = Number(contract.contracted_amount || 0)
    totals[contract.currency].contracted += amount
    totals[contract.currency].received += paid
    totals[contract.currency].outstanding += Math.max(0, amount - paid)
  }
  return totals
}
