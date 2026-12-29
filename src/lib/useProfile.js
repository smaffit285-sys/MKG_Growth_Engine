import { useEffect, useState } from 'react'
import { doc, onSnapshot } from 'firebase/firestore'
import { db } from './firebase'
export function useProfile(id) {
  const [row, set] = useState(null)
  useEffect(() => {
    if (id)
      return onSnapshot(
        doc(db, 'settings', 'growth-' + id),
        (snap) => set({ id, data: snap.data() || {} }),
        () => set({ id, error: true }),
      )
  }, [id])
  return !id ? {} : row?.id === id ? row.data : null
}
