import {runSequences} from '../server/sequences.mjs'
import { FieldValue } from 'firebase-admin/firestore'
import twilio from 'twilio'
import { database } from './website-intake.js'
import { createBrand } from '../src/lib/brand.js'
import { analyze, message, phone, today, plus } from '../src/lib/growth.mjs'

export function ready(env, now = new Date()) {
  const hour = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hourCycle: 'h23',
      hour: 'numeric',
    }).format(now),
  )
  return (
    hour >= 10 &&
    hour < 18 &&
    env.VERCEL_ENV === 'production' &&
    env.MKG_SMS_ENABLED === 'true' &&
    env.MKG_SENDER_VERIFIED === 'true' &&
    !!(
      env.TWILIO_ACCOUNT_SID &&
      env.TWILIO_AUTH_TOKEN &&
      env.TWILIO_NUMBER &&
      env.TWILIO_INBOUND_URL
    )
  )
}
export function approved(row, day, brand) {
  const a = row.p.approval
  return !!(
    a &&
    !row.block &&
    row.active &&
    row.job &&
    row.due === a.day &&
    row.due <= day &&
    row.due >= plus(day, -7) &&
    a.at?.seconds &&
    today(new Date(a.at.seconds * 1000)) >= plus(day, -7) &&
    a.service === row.job.id &&
    ['return', 'club', 'overnight'].includes(a.kind) &&
    a.body === message(a.kind, brand)
  )
}
const docs = (s) => s.docs.map((d) => ({ ...d.data(), id: d.id }))
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  const env = process.env
  if (
    req.method !== 'GET' ||
    !env.CRON_SECRET ||
    req.headers.authorization !== 'Bearer ' + env.CRON_SECRET
  )
    return res.status(401).end()
  if (!ready(env)) return res.json({ paused: true })
  const db = await database(),
    settings = db.collection('settings'),
    day = today(),
    brand = createBrand(env)
  const client = twilio(env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN, {
    autoRetry: false,
    timeout: 10000,
  })
  const candidates = docs(
    await settings
      .where('approval.day', '<=', day)
      .where('approval.day', '>=', plus(day, -7))
      .get(),
  )
  let count = 0
  for (const item of candidates
    .filter((x) => x.id.startsWith('growth-'))
    .slice(0, 20)) {
    const id = item.id.slice(7)
    const job = await db.runTransaction(async (tx) => {
      const [people, history, bills, prefs] = await Promise.all(
        [
          db.collection('customers'),
          db.collection('serviceRecords').where('customerId', '==', id),
          db.collection('invoices').where('customerId', '==', id),
          settings.doc(item.id),
        ].map((q) => tx.get(q)),
      )
      const row = analyze(
        {
          customers: docs(people),
          services: docs(history),
          invoices: docs(bills),
          settings: [{ ...prefs.data(), id: item.id }],
        },
        day,
      ).rows.find((r) => r.c.id === id)
      if (!row || !approved(row, day, brand)) return null
      const mobile = phone(row.c.phone),
        lock = settings.doc('send-' + row.job.id),
        a = row.p.approval
      const [blocked, prior, staff] = await Promise.all(
        [
          settings.doc('blocked-' + mobile),
          lock,
          db.collection('staffUsers').doc(a.by),
        ].map((q) => tx.get(q)),
      )
      if (
        blocked.exists ||
        prior.exists ||
        !['owner', 'admin'].includes(staff.data()?.role)
      )
        return null
      tx.create(lock, {
        state: 'reserved',
        at: FieldValue.serverTimestamp(),
        customerId: id,
        kind: a.kind,
      })
      return { lock, mobile, body: a.body, service: row.job.id }
    })
    if (!job) continue
    const { lock, mobile, body, service } = job
    let state = 'check_provider',
      sid = null
    try {
      if (
        !ready(env) ||
        (await settings.doc('blocked-' + mobile).get()).exists
      ) {
        await lock.update({ state: 'held' })
        continue
      }
      const sms = await client.messages.create({
        to: '+1' + mobile,
        from: env.TWILIO_NUMBER,
        body,
      })
      sid = sms.sid
      state = 'submitted'
      count++
    } catch (e) {
      if (e.code === 21610)
        await settings
          .doc('blocked-' + mobile)
          .set({ stop: true, at: FieldValue.serverTimestamp() })
    }
    const batch = db.batch()
    batch.update(lock, { state, sid })
    batch.set(db.collection('customerEvents').doc('retention-' + service), {
      customerId: id,
      eventType: 'retention_' + state,
      metadata: { service, sid },
      createdAt: FieldValue.serverTimestamp(),
    })
    await batch.commit()
    await db.runTransaction(async (tx) => {
      const ref = settings.doc(item.id),
        p = (await tx.get(ref)).data()
      if (p?.approval?.service === service)
        tx.update(ref, {
          approval: null,
          ...(sid ? { task: { service, done: true } } : {}),
        })
    })
  }
  const automatic=await runSequences(db,client,env,ready,day)
  return res.json({ submitted: count+automatic })
}
