import test from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateServiceTotals,
  serviceItemFromPreset,
} from '../src/lib/serviceMath.js'
import {
  schedule,
  today,
  analyze,
  matchContact,
  collected,
  balance,
  message,
} from '../src/lib/growth.mjs'
import { approved, ready } from '../api/retention.js'
import inbound from '../api/inbound-sms.js'
const day = '2026-12-29'
const c = {
  id: 'c',
  contactName: 'A',
  phone: '(305) 555-0123',
  marketingConsent: true,
}
const s = {
  id: 's',
  customerId: 'c',
  invoiceId: 'i',
  serviceDate: '2026-08-31',
  status: 'paid',
  growthVersion: 1,
  reviewStatus: 'requested',
}
const i = { id: 'i', customerId: 'c', status: 'paid', total: 120 }
const p = {
  id: 'growth-c',
  marketing: true,
  consentAt: 1,
  evidence: 'Signed form',
  mobile: '3055550123',
}
const input = { customers: [c], services: [s], invoices: [i], settings: [p] }
const row = (overrides) => analyze({ ...input, ...overrides }, day).rows[0]
test('Field and standalone invoices use the same rates and discounts', () => {
  const lineItems = [
    { ...serviceItemFromPreset('standard_8'), qty: 5 },
    serviceItemFromPreset('standard_7'),
  ]
  const a = calculateServiceTotals({
    lineItems,
    discountValue: 10,
    amountPaid: 20,
  })
  assert.equal(a.total, 60.5)
  assert.equal(a.balanceDue, 40.5)
  assert.deepEqual(
    a,
    calculateServiceTotals({
      items: lineItems,
      discountValue: 10,
      amountPaid: 20,
    }),
  )
  assert.equal(
    calculateServiceTotals({
      lineItems: [serviceItemFromPreset('knife_count')],
    }).total,
    80,
  )
})
test('Miami dates and cadence survive DST and year boundaries', () => {
  assert.equal(today(new Date('2026-12-30T01:00Z')), day)
  assert.equal(schedule('2026-12-29', 'restaurant').due, '2027-01-26')
  assert.equal(schedule('2026-03-01', 'home', [], 14).due, '2026-03-15')
  assert.equal(
    schedule('2026-07-20', 'home', [
      { ...s, serviceDate: '2026-01-01' },
      { ...s, serviceDate: '2026-04-11' },
    ]).days,
    90,
  )
})
test('One check-in per customer, snooze and completed tasks', () => {
  assert.equal(row().due, day)
  assert.equal(
    analyze(
      { ...input, services: [s, { ...s, serviceDate: '2026-01-01' }] },
      day,
    ).due.length,
    1,
  )
  assert.equal(
    row({ settings: [{ ...p, task: { service: 's', done: true } }] }).active,
    false,
  )
  assert.equal(
    row({ settings: [{ ...p, task: { service: 's', until: '2027-01-01' } }] })
      .due,
    '2027-01-01',
  )
  assert.equal(
    row({ settings: [{ ...p, task: { service: 'old', done: true } }] }).active,
    true,
  )
})
test('Fail closed on historical, shared, opted out, unpaid, unknown and managed contacts', () => {
  assert.equal(row().block, '')
  for (const overrides of [
    { settings: [] },
    { customers: [c, { ...c, id: 'other' }] },
    { services: [{ ...s, historical: true }] },
    { services: [{ ...s, growthVersion: null }] },
    { invoices: [{ ...i, status: 'sent' }] },
    { settings: [p, { id: 'blocked-' + p.mobile }] },
    ...['stop', 'booked', 'recurring', 'member', 'paused'].map((k) => ({
      settings: [{ ...p, [k]: true }],
    })),
  ])
    assert.ok(row(overrides).block)
})
test('Campaign approvals bind service, day and exact copy', () => {
  const brand = { ownerName: 'Owner', businessName: 'Business' }
  const approval = {
    kind: 'return',
    body: message('return', brand),
    day,
    service: 's',
    at: { seconds: Date.parse(day + 'T17:00Z') / 1000 },
  }
  const r = row({ settings: [{ ...p, approval }] })
  assert.ok(approved(r, day, brand))
  assert.ok(!approved(r, '2027-01-08', brand))
  assert.ok(!approved(r, day, { ...brand, ownerName: 'Different' }))
  assert.ok(!approved(row(), day, brand))
})
test('No dispatch without credentials or outside daytime', () => {
  const env = {
    VERCEL_ENV: 'production',
    MKG_SMS_ENABLED: 'true',
    MKG_SENDER_VERIFIED: 'true',
    TWILIO_NUMBER: 'x',
    TWILIO_ACCOUNT_SID: 'x',
    TWILIO_AUTH_TOKEN: 'x',
    TWILIO_INBOUND_URL: 'x',
  }
  assert.equal(ready(env, new Date(day + 'T16:00Z')), true)
  assert.equal(ready(env, new Date(day + 'T03:00Z')), false)
  assert.equal(ready({}, new Date(day + 'T16:00Z')), false)
})
test('Unsigned webhook cannot modify preferences', async () => {
  let code
  await inbound(
    { method: 'POST', body: {} },
    {
      status(n) {
        code = n
        return this
      },
      end() {},
    },
  )
  assert.equal(code, 403)
})
test('Disputed matches require human confirmation', () => {
  const ref = { customerPhone: '+13055550123' }
  assert.equal(matchContact(ref, [c]), c)
  assert.equal(matchContact(ref, [c, c]), null)
  assert.equal(
    matchContact({ ...ref, customerEmail: 'b@example.com' }, [
      { ...c, email: 'a@example.com' },
    ]),
    null,
  )
})
test('Paid, partial, draft, void and refunded amounts stay distinct', () => {
  assert.equal(collected(i), 120)
  assert.equal(balance({ ...i, status: 'sent', amountPaid: 20 }), 100)
  for (const status of ['void', 'draft', 'refunded'])
    assert.equal(collected({ ...i, status }), 0)
  assert.equal(balance({ ...i, status: 'sent', paymentStatus: 'refunded' }), 0)
})
import {inventory} from '../src/lib/requests.mjs'
import {validEndpoint} from '../server/lead-push.mjs'
test('One draft per numbered vision assessment, never one per uploaded angle',()=>{
 const text='1. Chef knife\nWhat I can see: damage\nLikely service: inspect\nBlade length: no reliable measurement yet.'
 assert.equal(inventory({assistantReply:text,photos:[{},{}]}).length,1)
 assert.equal(inventory({assistantReply:'Unable to assess'}).length,0)
 assert.equal(inventory({assistantReply:text+'\n\n'+text.replace('1.','2.')}).length,2)
})
test('Device registration limits destinations to browser push services',()=>{
 assert.equal(validEndpoint('https://fcm.googleapis.com/fcm/send/token'),true)
 assert.equal(validEndpoint('https://localhost/private'),false)
 assert.equal(validEndpoint('https://fcm.googleapis.com.example.org'),false)
})

import {serviceHandler} from '../api/services.js'
test('Authenticated closeout atomically links invoice, job, timeline, customer and schedule, and retries once',async()=>{
 const records=new Map([['staffUsers/operator',{role:'owner'}]])
 const db={
 collection:col=>({doc:(key='auto')=>({key:col+'/'+key,id:key,get:async()=>({data:()=>records.get(col+'/'+key)})})}),
 runTransaction:async callback=>{const writes=[];const put=(ref,data)=>writes.push([ref.key,data]);await callback({get:ref=>ref.get(),create:put,set:put,update:put});for(const [k,v] of writes)records.set(k,v)}
 }
 const handler=serviceHandler(async()=>db,async()=>({uid:'operator'}))
 const response={setHeader(){},status(n){this.code=n;return this},json(data){this.data=data}}
 const req={method:'POST',headers:{authorization:'Bearer test'},body:{action:'close',invoiceId:'i',serviceId:'s',newCustomer:{phone:'3055550100'},invoice:{customerId:'c',serviceRecordId:'s',invoiceNumber:'demo',total:12},service:{customerId:'c',historical:false,segment:'home',knives:[],lineItems:[serviceItemFromPreset('standard_8')],total:12,balanceDue:12,amountPaid:0,serviceDate:today(),reviewStatus:'requested',nextFollowUpDate:'2030-01-01'}}}
 await handler(req,response)
 assert.equal(response.data.ok,true)
 assert.equal(records.get('serviceRecords/s').invoiceId,'i')
 assert.equal(records.get('invoices/i').serviceRecordId,'s')
 assert.equal(records.get('customers/c').marketingConsent,false)
 assert.equal(records.get('customerEvents/auto').customerId,'c')
 assert.equal(records.get('settings/growth-c').segment,'home')
 await handler(req,response)
 assert.equal(records.size,6)
 records.set('staffUsers/operator',{role:'readonly'})
 await handler(req,response)
 assert.equal(response.code,403)
})
import {planRestore} from '../server/restore.mjs'
test('Historical preview groups repeat business, skips linked or ambiguous records and preserves distinct invoices',()=>{
 const bills=['a','b','c'].map(id=>({id,invoiceNumber:id,total:10,status:'paid',businessName:'Sample Bistro'}))
 const source={customers:[],bills,jobs:[{invoiceId:'c'}],accounts:[]}
 const text=bills.map((b,n)=>[b.id,'2024-01-0'+(n+1),10,'business',b.businessName].join('|')).join('\n')
 const {plan,held}=planRestore(text,source)
 assert.equal(plan.length,2);assert.equal(held.length,1);assert.equal(plan[0].customerId,plan[1].customerId)
 assert.equal(planRestore(text,{...source,customers:[bills[0],bills[1]]}).plan.length,0)
})
