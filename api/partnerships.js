import { gunzipSync } from 'node:zlib'
import { getAuth } from 'firebase-admin/auth'
import { database } from './website-intake.js'

// The directory is specific to this installation. Do not ship it in the client bundle.
export function directoryHandler(
  connect = database,
  verify = (t) => getAuth().verifyIdToken(t),
  read = () => process.env.PARTNERSHIP_DIRECTORY_GZ,
) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Robots-Tag', 'noindex')
    if (req.method !== 'GET') return res.status(405).end()
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token) return res.status(401).end()
    try {
      const db = await connect()
      const user = await verify(token).catch(() => null)
      if (!user) return res.status(401).end()
      const person = await db.collection('staffUsers').doc(user.uid).get()
      if (!['owner', 'admin'].includes(person.data()?.role))
        return res.status(403).end()
      const encoded = read()
      if (!encoded)
        return res.status(503).json({ error: 'No directory configured' })
      const rows = JSON.parse(
        gunzipSync(Buffer.from(encoded, 'base64'), {
          maxOutputLength: 2000000,
        }).toString(),
      )
      if (
        !Array.isArray(rows) ||
        new Set(rows.map((x) => x.key)).size !== rows.length
      )
        throw Error()
      return res.status(200).json(rows)
    } catch {
      return res
        .status(500)
        .json({ error: 'Directory temporarily unavailable' })
    }
  }
}
export default directoryHandler()
