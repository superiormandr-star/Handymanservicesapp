import test from 'node:test'
import assert from 'node:assert/strict'
import { dotMasterOutreachCheck } from '../cloudflare/dot-master-outreach.mjs'

const check = { source: 'Contractors', sourceId: 'Case-01', channel: 'email',
  recipient: ' Example+Bid@Company.COM ', requestId: 'req-1', campaignId: 'camp-1' }
const reserve = { ...check, mode: 'reserve', draftId: 'draft-1', draftRevision: 4, approvalId: 'approve-1' }
const authority = (inspect, extras = {}, status = 200) => ({
  SPC2_MASTER_OUTREACH: { async fetch(request) {
    const body = await request.json()
    inspect?.(request, body)
    return Response.json({ protocol: body.protocol, mode: body.mode, requestId: body.requestId,
      checkedHistory: true, checkedSuppression: true, checkedIdentity: true, checkedCampaign: true,
      outcome: 'clear', noReservationWritten: true, ...extras }, { status })
  } },
})
const parsed = async (env, payload, status = 200) => {
  const response = await dotMasterOutreachCheck(env, payload)
  assert.equal(response.status, status)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const body = await response.json()
  assert.equal(body.sendAuthorized, false)
  return body
}
test('default is a read-only authority check, normalizes identity without exposing it', async () => {
  const env = authority((request, body) => {
    assert.equal(request.url, 'https://master-outreach.internal/internal/v1/recruitment/check')
    assert.equal(request.redirect, 'manual')
    assert.equal(body.source, 'contractors')
    assert.equal(body.sourceId, 'Case-01')
    assert.equal(body.recipientToken, 'email:example+bid@company.com')
    assert.equal(body.approved, undefined)
    assert.equal(body.draftId, undefined)
  })
  assert.deepEqual(await parsed(env, { ...check, approved: true, draftId: 'ignored' }),
    { outcome: 'clear_for_review', verified: true, sendAuthorized: false })
})
test('phone and sms use one token and never infer non-NANP country', async () => {
  const env = authority((_request, body) => assert.equal(body.recipientToken, 'phone:+19095550100'))
  await parsed(env, { ...check, channel: 'phone', recipient: '(909) 555-0100' })
  await parsed(env, { ...check, channel: 'sms', recipient: '+1 (909) 555-0100' })
  await parsed(env, { ...check, channel: 'sms', recipient: '0020 555 0100' }, 400)
  await parsed(env, { ...check, recipient: '.wrong@company.com' }, 400)
  await parsed(env, { ...check, recipient: 'user@-company.com' }, 400)
})
test('unbound, empty, stale, incomplete or unexpected authority never clears a check', async () => {
  const variants = [
    {}, authority(null, { checkedSuppression: false }), authority(null, { checkedIdentity: false }),
    authority(null, { checkedCampaign: false }), authority(null, { requestId: 'other' }),
    authority(null, {}, 302), authority(null, { noReservationWritten: false }),
    { SPC2_MASTER_OUTREACH: { fetch: async () => Response.json({}) } },
    { SPC2_MASTER_OUTREACH: { fetch: async () => { throw new Error('internal issue') } } },
  ]
  for (const env of variants) assert.deepEqual(await parsed(env, check, 503),
    { outcome: 'master_unverified', verified: false, sendAuthorized: false })
})
test('duplicate, suppression and ambiguous outcome are visible but never authorize action', async () => {
  for (const outcome of ['duplicate', 'suppressed', 'not_approved', 'needs_reconciliation']) {
    assert.equal((await parsed(authority(null, { outcome, contact: check.recipient }), check)).outcome, outcome)
  }
})
test('reservation requires exact draft, revision, approval, and live limited atomic lease', async () => {
  const grant = { outcome: 'reserved', draftId: reserve.draftId, draftRevision: reserve.draftRevision,
    approvalId: reserve.approvalId, reservationId: 'lease-1', checkedExactApproval: true, atomicReservation: true,
    leaseExpiresAt: new Date(Date.now() + 60_000).toISOString() }
  const env = authority((request, body) => {
    assert.equal(request.url, 'https://master-outreach.internal/internal/v1/recruitment/reservation')
    assert.equal(body.draftRevision, 4)
    assert.equal(body.requestId, 'req-1')
  }, grant)
  assert.equal((await parsed(env, reserve)).reservationId, 'lease-1')
  for (const changed of [{ checkedExactApproval: false }, { atomicReservation: false }, { draftRevision: 3 },
    { approvalId: 'other' }, { leaseExpiresAt: '2020-01-01T00:00:00Z' },
    { leaseExpiresAt: new Date(Date.now() + 960_000).toISOString() }]) {
    await parsed(authority(null, { ...grant, ...changed }), reserve, 503)
  }
  await parsed(env, { ...reserve, approvalId: undefined, approved: true }, 400)
  await parsed(authority(null, grant), check, 503)
})
