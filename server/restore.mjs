import { FieldValue } from 'firebase-admin/firestore'
import {
  account,
  valid,
  paid,
  norm,
  name,
  today,
  phone,
} from '../src/lib/growth.mjs'
const asList = (s) => s.docs.map((d) => ({ ...d.data(), id: d.id }))
export function planRestore(text, { customers, bills, jobs, accounts }) {
  const lines = text.trim().split(/\r?\n/)
  if (lines.length > 50) throw new Error('Limit 50')
  const seen = new Set(),
    book = new Map(),
    plan = [],
    held = []
  for (const line of lines) {
    const [number, day, total, type, label] = line
      .split('|')
      .map((s) => s.trim())
    const matches = bills.filter((i) => i.invoiceNumber === number)
    const i = matches[0]
    function hold(reason) {
      held.push({ number, reason })
    }
    if (
      !number ||
      !label ||
      !['business', 'person', 'existing'].includes(type) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      !Number.isFinite(Date.parse(day)) ||
      new Date(day).toISOString().slice(0, 10) !== day ||
      day > today() ||
      matches.length !== 1 ||
      !valid(i) ||
      Number(total) !== Number(i.total) ||
      !Number(total) ||
      seen.has(number)
    ) {
      hold('Check invoice, date or amount')
      continue
    }
    seen.add(number)
    if (i.serviceRecordId || jobs.some((s) => s.invoiceId === i.id)) {
      hold('Already linked')
      continue
    }
    const key = norm(label)
    if (![i.customerName, i.businessName].some((n) => norm(n) === key)) {
      hold('Invoice name differs')
      continue
    }
    const people = customers.filter(
      (c) => norm(name(c)) === key || norm(c.name) === key,
    )
    if (
      people.length > 1 ||
      (!people.length && type === 'existing') ||
      (type === 'person' && !key.includes(' '))
    ) {
      hold('Confirm identity')
      continue
    }
    const person = people[0]
    if (
      (i.customerId && person?.id !== i.customerId) ||
      customers.some(
        (c) =>
          c.id !== person?.id &&
          ((i.customerPhone && phone(c.phone) === phone(i.customerPhone)) ||
            (i.customerEmail && norm(c.email) === norm(i.customerEmail))),
      ) ||
      (person &&
        ((person.phone &&
          i.customerPhone &&
          phone(person.phone) !== phone(i.customerPhone)) ||
          (person.email &&
            i.customerEmail &&
            norm(person.email) !== norm(i.customerEmail))))
    ) {
      hold('Contact conflict')
      continue
    }
    const ref = book.get(key) || person?.id || 'restored-' + i.id
    if (
      jobs.some((j) => j.customerId === ref && j.serviceDate === day) ||
      plan.some((j) => j.customerId === ref && j.day === day) ||
      (!person && customers.some((c) => c.id === ref))
    ) {
      hold('Check for duplicate')
      continue
    }
    const commercial = type === 'business'
    const matching = accounts.filter(
      (a) => norm(a.businessName) === key || a.customerId === ref,
    )
    if (
      commercial &&
      (matching.length > 1 ||
        (matching[0]?.customerId && matching[0].customerId !== ref))
    ) {
      hold('Account conflict')
      continue
    }
    book.set(key, ref)
    plan.push({
      number,
      day,
      invoiceId: i.id,
      label,
      customerId: ref,
      create: !person,
      commercial,
      commercialId: commercial ? matching[0]?.id || 'service-' + ref : null,
      existingAccount: !!matching.length,
    })
  }
  return { plan, held }
}
export async function restore(db, text, confirmed, uid) {
  const cols = [
    'customers',
    'invoices',
    'serviceRecords',
    'commercialAccounts',
  ].map((n) => db.collection(n))
  return db.runTransaction(async (tx) => {
    const [customers, bills, jobs, accounts] = await Promise.all(
      cols.map(async (col) => asList(await tx.get(col))),
    )
    const result = planRestore(text, { customers, bills, jobs, accounts })
    if (!confirmed) return result
    if (JSON.stringify(confirmed) !== JSON.stringify(result.plan))
      throw new Error('Recheck preview')
    const stamp = FieldValue.serverTimestamp(),
      created = new Set()
    for (const row of result.plan) {
      const i = bills.find((b) => b.id === row.invoiceId),
        job = cols[2].doc('history-' + i.id)
      const { label, day, commercial, customerId, commercialId } = row
      const c = {
        contactName: commercial ? '' : label,
        businessName: commercial ? label : '',
        phone: i.customerPhone || '',
        email: i.customerEmail || '',
        leadSource: 'historical_invoice',
        marketingConsent: false,
        createdAt: stamp,
        lastActivity: stamp,
      }
      if (!created.has(customerId)) {
        if (row.create) tx.create(cols[0].doc(customerId), c)
        if (commercial) {
          const ref = cols[3].doc(commercialId)
          if (!row.existingAccount)
            tx.create(ref, {
              ...account({ ...c, id: customerId }, stamp),
              source: 'historical_invoice',
            })
          else tx.update(ref, { customerId })
        }
        created.add(customerId)
      }
      tx.create(job, {
        historical: true,
        customerId,
        commercialId,
        invoiceId: i.id,
        invoiceNumber: i.invoiceNumber,
        serviceDate: day,
        status: paid(i) ? 'paid' : 'complete',
        paymentStatus: paid(i) ? 'paid' : i.paymentStatus || 'unpaid',
        reviewStatus: 'requested',
        reviewChannel: 'invoice_qr',
        lineItems: i.items || [],
        total: i.total,
        amountPaid: paid(i) ? i.total : i.amountPaid || 0,
        balanceDue: paid(i) ? 0 : (i.balanceDue ?? i.total),
        createdAt: stamp,
        actorUserId: uid,
        segment: commercial ? 'restaurant' : 'home',
      })
      tx.update(cols[1].doc(i.id), {
        customerId,
        serviceRecordId: job.id,
        commercialId,
        serviceDate: day,
      })
      tx.create(db.collection('customerEvents').doc(), {
        eventType: 'historical_service_linked',
        actorUserId: uid,
        customerId,
        metadata: { invoiceId: i.id, serviceDate: day },
        createdAt: stamp,
      })
    }
    return { saved: result.plan.length }
  })
}
