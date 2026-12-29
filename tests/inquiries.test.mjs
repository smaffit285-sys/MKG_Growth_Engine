import test from 'node:test'
import assert from 'node:assert/strict'
import {
  history,
  templates,
  followups,
  authorizedBody,
} from '../src/lib/inquiries.mjs'
import { today } from '../src/lib/growth.mjs'
const when = (s) => ({ seconds: Date.parse(s + 'T16:00:00Z') / 1000 })
const c = { id: 'p', firstName: 'Alex', phone: '3055550101' }
const p = {
  id: 'growth-p',
  mobile: c.phone,
  consentAt: when('2026-01-01'),
  marketing: true,
  evidence: 'Documented permission',
}
const a = {
  id: 'a',
  eventId: 'event',
  eventType: 'booking_request',
  source: 'home',
  customerId: 'p',
  status: 'new',
  createdAt: when('2026-02-01'),
  popupVersion: 1,
}
const data = {
  customers: [c],
  settings: [p],
  invoices: [],
  services: [],
  leadAlerts: [a],
}
const service = {
  id: 's',
  customerId: 'p',
  status: 'complete',
  serviceDate: '2026-02-03',
  createdAt: when('2026-02-03'),
  invoiceId: 'bill',
  growthVersion: 1,
  nextFollowUpDate: '2026-06-03',
}
const bill = { id: 'bill', customerId: 'p', status: 'paid', total: 45 }
const closed = { ...data, services: [service], invoices: [bill] }
const one = '2026-02-02',
  four = '2026-02-05',
  seven = '2026-02-08'
test('Calendar uses Miami dates, distinguishes missing evidence and avoids extra alerts', () => {
  const h = history({ ...data, events: [{ ...a, id: 'event' }] })
  assert.equal(h.items.length, 1)
  assert.equal(h.items[0].status, 'unknown')
  assert.equal(
    history({
      ...data,
      leadAlerts: [
        {
          ...a,
          createdAt: { seconds: Date.parse('2026-02-01T01:00Z') / 1000 },
        },
      ],
    }).items[0].date,
    '2026-01-31',
  )
  assert.equal(
    history({ ...data, leadAlerts: [{ ...a, eventType: 'review_submission' }] })
      .items[0].status,
    'excluded',
  )
})
test('Only one matched visit per lead, explicit source wins, no earlier service matches', () => {
  const extra = { ...a, id: 'b', eventId: 'b', createdAt: when('2026-02-02') }
  assert.deepEqual(
    history({ ...closed, leadAlerts: [a, extra] }).items.map((x) => x.status),
    ['linked', 'check'],
  )
  assert.deepEqual(
    history({
      ...closed,
      leadAlerts: [a, extra],
      services: [{ ...service, sourceEvent: 'event' }],
    }).items.map((x) => x.status),
    ['check', 'served'],
  )
  assert.equal(
    history({
      ...closed,
      services: [{ ...service, serviceDate: '2025-12-01' }],
    }).items[0].status,
    'check',
  )
})
test('Messages require separate copy approval, no backlog or modified wording', () => {
  const item = followups(data, one)[0]
  assert.equal(item.kind, 'first')
  assert.equal(authorizedBody(item, data.settings), null)
  const cfg = {
    id: 'program-conversion',
    paused: false,
    starts: '2026-02-01',
    approvedAt: when('2026-01-31'),
    approvedBy: 'owner',
    copy: templates,
    approvedCopy: templates,
  }
  assert.equal(authorizedBody(item, [cfg]).body, templates.first)
  assert.equal(authorizedBody(item, [{ ...cfg, starts: one }]), null)
  assert.equal(
    authorizedBody(item, [{ ...cfg, copy: { first: templates.last } }]),
    null,
  )
  assert.equal(authorizedBody(item, [{ ...cfg, paused: true }]), null)
})
test('Sequence is ordered, each step once with no catch-up', () => {
  const first = { id: 'inquirySend-a-first', state: 'submitted', alertId: 'a' }
  const next = { ...first, id: 'inquirySend-a-photo' }
  assert.equal(followups(data, four).length, 0)
  assert.equal(
    followups({ ...data, settings: [p, first] }, four)[0].kind,
    'photo',
  )
  assert.equal(
    followups({ ...data, settings: [p, first, next] }, seven)[0].kind,
    'last',
  )
  assert.equal(
    followups({ ...data, settings: [p, first, next] }, four).length,
    0,
  )
  assert.equal(
    followups({ ...data, settings: [p, first, next] }, '2026-02-11').length,
    0,
  )
})
test('No conversion outreach for booked, answered, duplicate, excluded, serviced or opted out leads', () => {
  for (const changes of [
    { leadAlerts: [{ ...a, status: 'scheduled' }] },
    { customers: [c, { ...c, id: 'q' }] },
    { settings: [] },
    { settings: [p, { id: 'blocked-' + c.phone }] },
    { settings: [p, { id: 'reply-123', from: c.phone, at: when(one) }] },
    { settings: [p, { id: 'inquiry-a', outcome: 'excluded' }] },
    { settings: [{ ...p, booked: true }] },
    { services: [service] },
    { invoices: [bill] },
  ])
    assert.equal(followups({ ...data, ...changes }, one).length, 0)
})
test('One reactivation needs a confirmed outcome and a specific day', () => {
  const override = { id: 'inquiry-a', outcome: 'no', revisit: '2026-03-01' }
  assert.equal(followups(data, override.revisit).length, 0)
  assert.equal(
    followups({ ...data, settings: [p, override] }, override.revisit)[0].kind,
    'older',
  )
  assert.equal(
    followups(
      { ...data, settings: [p, override, { id: 'reactivation-' + c.phone }] },
      override.revisit,
    ).length,
    0,
  )
})
test('Return program respects service dates, segment and existing protections', () => {
  const due = service.nextFollowUpDate
  assert.equal(followups(closed, due)[0].kind, 'home')
  assert.equal(
    followups({ ...closed, settings: [{ ...p, segment: 'chef' }] }, due)[0]
      .kind,
    'pro',
  )
  for (const changes of [
    { services: [{ ...service, historical: true }] },
    { invoices: [] },
    { settings: [p, { id: 'send-s' }] },
    { settings: [{ ...p, member: true }] },
    { settings: [{ ...p, approval: { service: 's' } }] },
  ])
    assert.equal(followups({ ...closed, ...changes }, due).length, 0)
  assert.ok(today())
})
import { openRequests } from '../src/lib/inquiries.mjs'
test('Today excludes internal tests and confirmed historical service, holds manual reviews and class requests', () => {
  const check = {
    ...data,
    settings: [p, { id: 'inquiry-a', outcome: 'check' }],
  }
  assert.equal(openRequests(check).length, 1)
  assert.equal(followups(check, one).length, 0)
  assert.equal(
    openRequests({
      ...closed,
      settings: [p, { id: 'inquiry-a', outcome: 'served' }],
    }).length,
    0,
  )
  assert.equal(
    openRequests({ ...data, customers: [{ ...c, firstName: 'Test' }] }).length,
    0,
  )
  assert.equal(
    followups(
      {
        ...data,
        leadAlerts: [{ ...a, serviceType: 'knife_skills_intensive' }],
      },
      one,
    ).length,
    0,
  )
})

test('Day seven ends the inquiry sequence and skips conversions, replies and prior sends', () => {
  const settings = [p, ...['first', 'photo'].map(kind=>({id:'inquirySend-a-'+kind,state:'submitted',alertId:'a'}))]
  assert.match(templates.last, /Are your knives still dull\? What's holding you back\?/)
  assert.equal(followups({...closed,settings}, seven).length, 0)
  assert.equal(followups({...data,settings:[...settings,{id:'reply-last',from:c.phone,at:when(four)}]}, seven).length, 0)
  assert.equal(followups({...data,settings:[...settings,{id:'inquirySend-a-last',state:'submitted',alertId:'a'}]}, seven).length, 0)
})
