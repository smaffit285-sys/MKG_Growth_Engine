import { FieldValue } from 'firebase-admin/firestore'
import {
  followups,
  authorizedBody,
  campaignId,
  groups,
} from '../src/lib/inquiries.mjs'
import { today } from '../src/lib/growth.mjs'
const lists = {
  customers: 'customers',
  services: 'serviceRecords',
  invoices: 'invoices',
  settings: 'settings',
  leadAlerts: 'leadAlerts',
}
async function readData(db, tx = null, cid = null) {
  const result = {}
  await Promise.all(
    Object.entries(lists).map(async ([key, path]) => {
      const q =
        cid && ['services', 'leadAlerts'].includes(key)
          ? db.collection(path).where('customerId', '==', cid)
          : db.collection(path)
      const data = await (tx ? tx.get(q) : q.get())
      result[key] = data.docs.map((d) => ({ ...d.data(), id: d.id }))
    }),
  )
  return result
}
export async function runSequences(db, client, env, ready, day) {
  const settings = db.collection('settings')
  const configs = await Promise.all(
    Object.keys(groups).map((g) => settings.doc(campaignId(g)).get()),
  )
  if (!configs.some((s) => s.data()?.approvedBy && s.data()?.paused === false))
    return 0
  const initial = await readData(db)
  const candidates = followups(initial, day).filter((i) =>
    authorizedBody(i, initial.settings),
  )
  let submitted = 0
  for (const candidate of candidates.slice(0, 20)) {
    const lock = settings.doc(candidate.key)
    const send = await db.runTransaction(async (tx) => {
      const state = await readData(db, tx, candidate.customerId)
      const item = followups(state, day).find(
        (x) =>
          x.key === candidate.key &&
          x.customerId === candidate.customerId &&
          x.mobile === candidate.mobile,
      )
      if (!item || state.settings.some((x) => x.id === item.key)) return null
      const approval = authorizedBody(item, state.settings)
      if (
        !approval ||
        approval.body !== authorizedBody(candidate, initial.settings)?.body
      )
        return null
      const staff = await tx.get(db.collection('staffUsers').doc(approval.by))
      if (!['admin', 'owner'].includes(staff.data()?.role)) return null
      tx.create(lock, {
        state: 'reserved',
        at: FieldValue.serverTimestamp(),
        customerId: item.customerId,
        kind: item.kind,
        alertId: item.alertId || null,
        approvedBy: approval.by,
      })
      return { ...item, ...approval }
    })
    if (!send) continue
    const { customerId, mobile, kind, body, key, service } = send
    let status = 'check_provider',
      sid = null
    try {
      const check = await readData(db, null, customerId)
      check.settings = check.settings.filter((x) => x.id !== key)
      const current = followups(check, day).find(
        (x) =>
          x.key === key && x.mobile === mobile && x.customerId === customerId,
      )
      if (
        !ready(env) ||
        today() !== day ||
        !current ||
        authorizedBody(current, check.settings)?.body !== body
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
      status = 'submitted'
      submitted++
    } catch (e) {
      if (e.code === 21610)
        await settings
          .doc('blocked-' + mobile)
          .set({ stop: true, at: FieldValue.serverTimestamp() })
    }
    const batch = db.batch()
    batch.update(lock, { state: status, sid })
    batch.create(db.collection('customerEvents').doc('sequence-' + key), {
      customerId,
      eventType: 'followup_' + status,
      metadata: {
        kind,
        body,
        sid,
        service: service || null,
        alertId: send.alertId || null,
      },
      createdAt: FieldValue.serverTimestamp(),
    })
    if (sid && service)
      batch.set(
        settings.doc('growth-' + customerId),
        { task: { service, done: true } },
        { mergeFields: ['task'] },
      )
    await batch.commit()
  }
  return submitted
}
