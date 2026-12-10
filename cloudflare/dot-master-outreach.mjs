// The Master owner service is the sole authority. No DB fallback and no send path.
const protocol = 'spc2-master-outreach-v1'
const identifier = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const sourceType = /^[a-z0-9][a-z0-9_.-]{0,63}$/
const email = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/
const maximumLeaseMs = 15 * 60 * 1000

function result(status, fields) {
  return Response.json({ ...fields, sendAuthorized: false }, {
    status, headers: { 'cache-control': 'no-store' },
  })
}
function text(value) { return typeof value === 'string' ? value.trim() : '' }
function contactToken(channel, value) {
  const raw = text(value)
  if (channel === 'email') {
    const address = raw.toLowerCase()
    if (address.length > 254 || !email.test(address)) return null
    const [local, domain] = address.split('@')
    if (local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..') ||
        domain.split('.').some(label => label.length > 63 || label.startsWith('-') || label.endsWith('-'))) return null
    return `email:${address}`
  }
  if (['phone', 'sms'].includes(channel) && /^\+?[0-9(). -]{7,24}$/.test(raw)) {
    const digits = raw.replace(/\D/g, '')
    const canonical = raw.startsWith('+') ? '+' + digits :
      /^[2-9]\d{9}$/.test(digits) ? '+1' + digits :
      /^1[2-9]\d{9}$/.test(digits) ? '+' + digits : ''
    if (/^\+[1-9]\d{7,14}$/.test(canonical)) return `phone:${canonical}`
  }
  return null
}

export async function dotMasterOutreachCheck(env, payload) {
  const mode = payload?.mode ?? 'check'
  const source = text(payload?.source).toLowerCase()
  const sourceId = text(payload?.sourceId)
  const channel = text(payload?.channel).toLowerCase()
  const recipientToken = contactToken(channel, payload?.recipient)
  const requestId = text(payload?.requestId)
  const campaignId = text(payload?.campaignId)
  const draftId = text(payload?.draftId)
  const approvalId = text(payload?.approvalId)
  const draftRevision = payload?.draftRevision
  if (!['check', 'reserve'].includes(mode) || !sourceType.test(source) ||
      ![sourceId, requestId, campaignId].every(value => identifier.test(value)) || !recipientToken ||
      (mode === 'reserve' && (![draftId, approvalId].every(value => identifier.test(value)) ||
         !Number.isSafeInteger(draftRevision) || draftRevision < 1))) {
    return result(400, { outcome: 'invalid_request', verified: false })
  }
  const service = env?.SPC2_MASTER_OUTREACH
  const unavailable = () => result(503, { outcome: 'master_unverified', verified: false })
  if (typeof service?.fetch !== 'function') return unavailable()
  const requestBody = { protocol, mode, source, sourceId, channel, recipientToken, requestId, campaignId }
  if (mode === 'reserve') Object.assign(requestBody, { draftId, draftRevision, approvalId })
  const endpoint = mode === 'check' ? 'check' : 'reservation'
  const abort = new AbortController()
  let timer
  try {
    const answer = await Promise.race([
      (async () => {
        const response = await service.fetch(new Request(`https://master-outreach.internal/internal/v1/recruitment/${endpoint}`, {
          method: 'POST', redirect: 'manual', signal: abort.signal,
          headers: { 'content-type': 'application/json' }, body: JSON.stringify(requestBody),
        }))
        return response.status === 200 ? await response.json() : null
      })(),
      new Promise(resolve => { timer = setTimeout(() => { abort.abort(); resolve(null) }, 4000) }),
    ])
    if (answer?.protocol !== protocol || answer.requestId !== requestId || answer.mode !== mode ||
        answer.checkedHistory !== true || answer.checkedSuppression !== true ||
        answer.checkedIdentity !== true || answer.checkedCampaign !== true) return unavailable()
    if (['duplicate', 'suppressed', 'not_approved', 'needs_reconciliation'].includes(answer.outcome)) {
      return result(200, { outcome: answer.outcome, verified: true })
    }
    if (mode === 'check' && answer.outcome === 'clear' && answer.noReservationWritten === true) {
      return result(200, { outcome: 'clear_for_review', verified: true })
    }
    const expires = typeof answer.leaseExpiresAt === 'string' ? Date.parse(answer.leaseExpiresAt) : NaN
    const now = Date.now()
    if (mode === 'reserve' && answer.outcome === 'reserved' && answer.checkedExactApproval === true &&
        answer.atomicReservation === true && answer.draftId === draftId &&
        answer.draftRevision === draftRevision && answer.approvalId === approvalId &&
        typeof answer.reservationId === 'string' && identifier.test(answer.reservationId) &&
        expires > now && expires <= now + maximumLeaseMs) {
      return result(200, { outcome: 'reserved', verified: true, reservationId: answer.reservationId,
        leaseExpiresAt: new Date(expires).toISOString() })
    }
    return unavailable()
  } catch {
    return unavailable()
  } finally {
    clearTimeout(timer)
  }
}
