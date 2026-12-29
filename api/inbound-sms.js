import twilio from 'twilio'
import { FieldValue } from 'firebase-admin/firestore'
import { database } from './website-intake.js'
import { phone } from '../src/lib/growth.mjs'

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end()
  const {
    TWILIO_INBOUND_URL: url,
    TWILIO_AUTH_TOKEN: token,
    TWILIO_NUMBER: sender,
    TWILIO_ACCOUNT_SID: sid,
  } = process.env
  const data = req.body || {}
  if (
    !token ||
    !url ||
    !sid ||
    !sender ||
    data.AccountSid !== sid ||
    data.To !== sender ||
    !twilio.validateRequest(
      token,
      req.headers['x-twilio-signature'] || '',
      url,
      data,
    )
  )
    return res.status(403).end()
  const mobile = phone(data.From)
  if (!/^\d{10}$/.test(mobile) || !/^SM[a-f0-9]{32}$/i.test(data.MessageSid))
    return res.status(400).end()
  const body = String(data.Body || '')
    .trim()
    .slice(0, 1600)
  const stop =
    data.OptOutType === 'STOP' ||
    /^(stop|stopall|quit|end|revoke|opt\s*out|unsubscribe|cancel)\b/i.test(body)
  const db = await database(),
    settings = db.collection('settings')
  await db.runTransaction(async (tx) => {
    const receipt = settings.doc('reply-' + data.MessageSid)
    if ((await tx.get(receipt)).exists) return
    const at = FieldValue.serverTimestamp()
    tx.create(receipt, { from: mobile, body, at, stop })
    if (stop) tx.set(settings.doc('blocked-' + mobile), { at, stop: true })
    if (/^sharp$/i.test(body))
      tx.set(db.collection('leadAlerts').doc(data.MessageSid), {
        status: 'new',
        source: 'inbound_sms',
        phone: mobile,
        serviceType: 'Sharp After Dark',
        createdAt: at,
      })
  })
  return res
    .status(200)
    .setHeader('Content-Type', 'text/xml')
    .end('<Response/>')
}
