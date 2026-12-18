// Automatic mode may authorize attributed trusted-source reports without an independent verifier.
// The database checks source rights, content integrity and the configured media policy.
const empty = () => ({ scheduled: 0, held: 0, awaiting_readiness: 0, skipped: true })

export async function processTrustedPublicationBatch(db, settings, limit = 1) {
  if (settings?.editorial_auto_enabled !== true || settings.publishing_mode !== 'automatic' || settings.approval_mode !== 'automatic') return empty()
  if (!Number.isInteger(limit) || limit < 1 || limit > 5) throw new Error('Invalid publication handoff batch size')
  const { data, error } = await db.rpc('prime_media_process_trusted_publications', { p_limit: limit })
  if (error) throw new Error('Trusted-source publication handoff failed: ' + (error.code || 'RPC error'))
  if (!data || typeof data !== 'object' || typeof data.skipped !== 'boolean' ||
    !['scheduled', 'held', 'awaiting_readiness'].every(k => Number.isSafeInteger(data[k]) && data[k] >= 0) ||
    data.scheduled + data.held > limit || (data.skipped && (data.scheduled || data.held))) {
    throw new Error('Unexpected publication handoff response')
  }
  return { scheduled: data.scheduled, held: data.held, awaiting_readiness: data.awaiting_readiness, skipped: data.skipped }
}

