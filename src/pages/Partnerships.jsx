import { useState, useEffect } from 'react'
import {
  collection,
  doc,
  getDocs,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore'
import { useAuth } from '../contexts/AuthContext'
import { db } from '../lib/firebase'
import { changes } from '../lib/partnerships.mjs'
import Territory from './Territory'
const normalize = (name) =>
  String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
export default function Partnerships() {
  const { currentUser } = useAuth()
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    async function load() {
      const token = await currentUser.getIdToken()
      const response = await fetch('/api/partnerships', {
        headers: { Authorization: 'Bearer ' + token },
        cache: 'no-store',
      })
      if (!response.ok)
        throw Error(
          response.status === 403
            ? 'Owner or admin access is required.'
            : 'Could not load the private directory. Check your connection and sign in again.',
        )
      const prospects = await response.json()
      const accounts = (
        await getDocs(collection(db, 'commercialAccounts'))
      ).docs.map((s) => ({ ...s.data(), id: s.id }))
      if (live)
        setRows(
          prospects.map((x) => {
            const a = accounts.find((row) => row.partnershipKey === x.key)
            const existing = accounts.find(
              (row) =>
                !row.partnershipKey &&
                normalize(row.businessName) === normalize(x.n),
            )
            return {
              ...x,
              stage: 'New',
              phone: x.ph,
              email: x.e,
              person: x.role,
              ...a?.partnership,
              docId: a?.id,
              possibleMatch: existing?.id,
            }
          }),
        )
    }
    load().catch((e) => {
      if (live) setError(e.message || 'Could not load the map.')
    })
    return () => {
      live = false
    }
  }, [currentUser])
  async function save(x, form, entry) {
    const ref = doc(db, 'commercialAccounts', x.docId || x.key)
    const update = changes(x, form, entry, new Date().toISOString())
    if (x.possibleMatch && !x.docId)
      throw Error(
        'A commercial account already uses this name. Review it in Commercial before creating another.',
      )
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref),
        prior = snap.data()
      if (
        (snap.exists() && prior.partnershipKey !== x.key) ||
        (!snap.exists() && x.docId) ||
        (prior?.partnership?.revision || 0) !== (x.revision || 0)
      )
        throw Error(
          'This account changed. Refresh before saving to avoid overwriting a newer update.',
        )
      tx.set(
        ref,
        {
          ...update,
          ...(!snap.exists() ? { createdAt: serverTimestamp() } : {}),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      )
    })
    setRows((old) =>
      old.map((row) =>
        row.key === x.key
          ? { ...row, ...update.partnership, docId: ref.id }
          : row,
      ),
    )
  }
  if (!rows)
    return (
      <div className="p-8" role="status">
        {error || 'Loading private partnership map…'}
        {error && (
          <button className="ml-4 underline" onClick={() => location.reload()}>
            Retry
          </button>
        )}
      </div>
    )
  return <Territory rows={rows} save={save} />
}
