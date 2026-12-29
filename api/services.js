import {restore} from '../server/restore.mjs'
import { getAuth } from 'firebase-admin/auth'
import { FieldValue } from 'firebase-admin/firestore'
import { database } from './website-intake.js'
import { balance, paid, today, account, phone } from '../src/lib/growth.mjs'
import { calculateServiceTotals } from '../src/lib/serviceMath.js'

const id = (v) =>
  typeof v === 'string' &&
  /^[\w.:-]{1,180}$/.test(v) &&
  !['.', '..'].includes(v)
const date = (v) =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  v <= today()
const stamp = () => FieldValue.serverTimestamp()
const pick = (source, keys) =>
  Object.fromEntries(
    keys
      .split(' ')
      .filter((k) => Object.hasOwn(source, k))
      .map((k) => [k, source[k]]),
  )
export function serviceHandler(
  connect = database,
  verify = (t) => getAuth().verifyIdToken(t),
) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store')
    const token = String(req.headers.authorization || '').replace(
      /^Bearer /i,
      '',
    )
    if (!token) return res.status(401).end()
    try {
      const db = await connect()
      const user = await verify(token).catch(() => null)
      if (
        !user ||
        !['owner', 'admin'].includes(
          (await db.collection('staffUsers').doc(user.uid).get()).data()?.role,
        )
      )
        return res
          .status(403)
          .json({ error: 'Owner or admin access required.' })
      const jobs = db.collection('serviceRecords'),
        invoices = db.collection('invoices'),
        customers = db.collection('customers')
      if (req.method === 'GET') {
        const cid = req.query?.customer
        if (cid && !id(cid)) return res.status(400).end()
        const docs = await (
          cid ? jobs.where('customerId', '==', cid) : jobs
        ).get()
        const data = docs.docs.map((d) => {
          const s = d.data()
          if (!cid) delete s.knives
          return {
            ...s,
            createdAt: { seconds: s.createdAt?.seconds || 0 },
            id: d.id,
          }
        })
        return res.json({
          services: data.sort(
            (a, b) => b.createdAt.seconds - a.createdAt.seconds,
          ),
        })
      }
      if (req.method !== 'POST') return res.status(405).end()
      const {
        action,
        invoiceId,
        serviceId,
        service: s,
        invoice: i,
        newCustomer,
        visit,
        amount,
        customerId,
      } = req.body || {}
      if(action==='restore')return res.json(await restore(db,req.body.text,req.body.confirmed,user.uid))
      if (!id(invoiceId)) return res.status(400).end()
      const ref = invoices.doc(invoiceId)
      if (action === 'close') {
        if (
          !id(serviceId) ||
          !id(s?.customerId) ||
          s.customerId !== i?.customerId ||
          i.serviceRecordId !== serviceId ||
          !date(s.serviceDate) ||
          !s.lineItems?.length ||
          !Array.isArray(s.knives) ||
          (s.commercialId && !id(s.commercialId))
        )
          return res.status(400).end()
        const totals = calculateServiceTotals(s)
        if (
          s.total !== totals.total ||
          i.total !== totals.total ||
          s.amountPaid !== totals.amountPaid ||
          s.balanceDue !== totals.balanceDue ||
          s.lineItems.some(
            (l) => !(Number(l.qty) > 0) || !(Number(l.unitPrice) >= 0),
          )
        )
          return res
            .status(400)
            .json({ error: 'Verify quantities and invoice totals.' })
        const c = customers.doc(s.customerId),
          job = jobs.doc(serviceId)
        const historical = s.serviceDate !== today() || s.historical
        await db.runTransaction(async (tx) => {
          const customer = (await tx.get(c)).data()
          const old = (await tx.get(ref)).data()
          if (old?.serviceRecordId === serviceId && old.customerId === c.id)
            return
          if (!!customer === !!newCustomer || old) throw new Error('conflict')
          if (s.commercialId && !historical && s.businessName) {
            const business = db
              .collection('commercialAccounts')
              .doc(s.commercialId)
            const existing = (await tx.get(business)).data()
            if (!existing)
              tx.create(
                business,
                account(
                  {
                    id: c.id,
                    businessName: s.businessName,
                    contactName: s.contactName,
                    phone: s.customerPhone,
                    email: s.customerEmail,
                    address: s.customerAddress,
                  },
                  stamp(),
                ),
              )
            else if (!existing.customerId)
              tx.update(business, { customerId: c.id })
          }
          const times = { createdAt: stamp(), updatedAt: stamp() }
          const payment = {
            ...totals,
            paymentStatus:
              totals.balanceDue <= 0 ? 'paid' : totals.paymentStatus,
          }
          tx.create(job, {
            ...s,
            ...payment,
            ...times,
            historical,
            invoiceId,
            invoiceNumber: i.invoiceNumber,
            actorUserId: user.uid,
            reviewRequestedAt: s.reviewStatus === 'requested' ? stamp() : null,
          })
          tx.create(ref, { ...i, ...times, ...payment })
          const patch = {
            reviewStatus:
              customer?.reviewStatus === 'posted' ? 'posted' : s.reviewStatus,
            nextFollowUpDate: s.nextFollowUpDate,
            lastServiceDate: s.serviceDate,
            lastInvoiceId: invoiceId,
            lastActivity: stamp(),
          }
          if (!customer)
            tx.create(c, {
              ...pick(
                newCustomer,
                'businessName contactName firstName lastName phone email address preferredPricing referralSource notes membershipTier rewardsBalance totalReferrals completedReferrals leadSource',
              ),
              ...patch,
              marketingConsent: false,
              normalizedPhone: phone(newCustomer.phone),
              normalizedEmail: String(newCustomer.email || '')
                .trim()
                .toLowerCase(),
              createdAt: stamp(),
            })
          else if (
            !customer.lastServiceDate ||
            customer.lastServiceDate <= s.serviceDate
          )
            tx.update(c, patch)
          if (!historical)
            tx.set(
              db.collection('settings').doc('growth-' + c.id),
              { booked: false, segment: s.segment },
              { merge: true },
            )
          tx.create(db.collection('customerEvents').doc(), {
            eventType: 'sharpening_completed',
            customerId: c.id,
            actorUserId: user.uid,
            createdAt: stamp(),
            metadata: {
              invoiceId,
              serviceRecordId: serviceId,
              invoiceNumber: i.invoiceNumber,
              total: s.total,
              paymentStatus: payment.paymentStatus,
              reviewStatus: s.reviewStatus,
              nextFollowUpDate: s.nextFollowUpDate,
            },
          })
        })
      } else if (action === 'settle' || action === 'history') {
        await db.runTransaction(async (tx) => {
          const bill = (await tx.get(ref)).data()
          if (!bill) throw new Error('missing')
          if (action === 'history') {
            if (
              !date(visit) ||
              !id(customerId) ||
              bill.customerId !== customerId ||
              bill.serviceRecordId ||
              !paid(bill)
            )
              throw new Error('history')
            const previous = await tx.get(
              jobs.where('customerId', '==', customerId),
            )
            if (
              previous.docs.some(
                (d) =>
                  d.data().serviceDate === visit ||
                  d.data().invoiceId === invoiceId,
              )
            )
              throw new Error('duplicate')
            const job = jobs.doc('history-' + invoiceId)
            tx.create(job, {
              historical: true,
              customerId,
              invoiceId,
              invoiceNumber: bill.invoiceNumber || '',
              serviceDate: visit,
              status: 'paid',
              paymentStatus: 'paid',
              reviewStatus: 'requested',
              reviewChannel: 'invoice_qr',
              lineItems: bill.items || [],
              total: bill.total,
              amountPaid: bill.total,
              balanceDue: 0,
              createdAt: stamp(),
            })
            tx.update(ref, { serviceRecordId: job.id, serviceDate: visit })
            return
          }
          if (!amount || balance(bill) !== amount) throw new Error('changed')
          const patch = {
            status: 'paid',
            paymentStatus: 'paid',
            amountPaid: bill.total,
            balanceDue: 0,
            updatedAt: stamp(),
          }
          if (bill.serviceRecordId) {
            if (!id(bill.serviceRecordId)) throw new Error('bad link')
            const job = jobs.doc(bill.serviceRecordId),
              data = (await tx.get(job)).data()
            if (
              !data ||
              data.invoiceId !== invoiceId ||
              data.total !== bill.total
            )
              throw new Error('link')
            tx.update(job, patch)
          }
          tx.update(ref, patch)
          tx.create(db.collection('customerEvents').doc(), {
            customerId: bill.customerId || null,
            eventType: 'invoice_paid',
            actorUserId: user.uid,
            metadata: { invoiceId, received: amount },
            createdAt: stamp(),
          })
        })
      } else return res.status(400).end()
      return res.json({ ok: true })
    } catch {
      return res
        .status(409)
        .json({
          error:
            'Unable to verify service data. Refresh and check the linked customer, invoice and date.',
        })
    }
  }
}
export default serviceHandler()
