import * as webpush from 'web-push'
import { createHash } from 'node:crypto'
const hosts = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
  'push.apple.com',
]
export function validEndpoint(value) {
  try {
    const u = new URL(value)
    return (
      u.protocol === 'https:' &&
      !u.port &&
      !u.username &&
      !u.password &&
      (hosts.includes(u.hostname) ||
        u.hostname.endsWith('.push.apple.com') ||
        u.hostname.endsWith('.notify.windows.com'))
    )
  } catch {
    return false
  }
}
export const deviceId = (s) =>
  createHash('sha256').update(s.endpoint).digest('hex')
export async function keys(db) {
  const ref = db.collection('privateConfig').doc('push')
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (snap.exists) return snap.data()
    const pair = webpush.generateVAPIDKeys()
    tx.create(ref, pair)
    return pair
  })
}
export async function notifyDevices(db, customerId, eventId, count) {
  const devices = await db.collection('pushDevices').limit(30).get()
  if (devices.empty) return
  const pair = await keys(db)
  const payload = JSON.stringify({ customerId, eventId, count })
  await Promise.all(
    devices.docs.map(async (d) => {
      const { uid, subscription } = d.data()
      if (!validEndpoint(subscription?.endpoint)) return
      const role = (await db.collection('staffUsers').doc(uid).get()).data()
        ?.role
      if (!['owner', 'admin'].includes(role)) return
      try {
        await webpush.sendNotification(subscription, payload, {
          vapidDetails: {
            ...pair,
            subject: 'https://mkggrowthengine.vercel.app',
          },
          TTL: 86400,
          timeout: 4500,
        })
      } catch (e) {
        if ([404, 410].includes(e.statusCode)) await d.ref.delete()
        else console.warn('Push delivery failed', e.statusCode)
      }
    }),
  )
}
