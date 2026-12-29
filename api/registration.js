import { database } from './website-intake.js'
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).end()
  const { phone, referralCode } = req.body || {}
  const byCode =
    typeof referralCode === 'string' &&
    /^[a-zA-Z0-9_-]{5,64}$/.test(referralCode)
  if (
    !byCode &&
    !(typeof phone === 'string' && /^[+() .\d-]{7,30}$/.test(phone))
  )
    return res.status(400).end()
  try {
    const db = await database()
    const snap = await db
      .collection('customers')
      .where(
        byCode ? 'referralCode' : 'phone',
        '==',
        byCode ? referralCode : phone,
      )
      .limit(1)
      .get()
    if (!byCode) return res.json({ registered: !snap.empty })
    const hit = snap.docs[0]
    return res.json(
      hit ? { id: hit.id, firstName: hit.data().firstName || '' } : {},
    )
  } catch {
    return res.status(503).end()
  }
}
