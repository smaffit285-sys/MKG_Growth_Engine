import { getAuth } from 'firebase-admin/auth'
import { database } from './website-intake.js'
import { keys, validEndpoint, deviceId } from '../server/lead-push.mjs'
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).end()
  const token = String(req.headers.authorization || '').replace(/^Bearer /, '')
  if (!token) return res.status(401).end()
  const db = await database()
  const user = await getAuth()
    .verifyIdToken(token)
    .catch(() => null)
  if (
    !user ||
    !['owner', 'admin'].includes(
      (await db.collection('staffUsers').doc(user.uid).get()).data()?.role,
    )
  )
    return res.status(403).end()
  const { action, subscription: s } = req.body || {}
  if (action === 'key')
    return res.json({ publicKey: (await keys(db)).publicKey })
  if (
    !validEndpoint(s?.endpoint) ||
    !s.keys?.auth ||
    !s.keys?.p256dh ||
    JSON.stringify(s).length > 4096
  )
    return res.status(400).end()
  const ref = db.collection('pushDevices').doc(deviceId(s))
  if (action === 'remove') await ref.delete()
  else if (action === 'enable')
    await ref.set({ uid: user.uid, subscription: s })
  else return res.status(400).end()
  return res.json({ ok: true })
}
