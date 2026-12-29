import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  collection,
  onSnapshot,
  query,
  where,
  doc,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore'
import { useAuth } from '../contexts/AuthContext'
import { db } from '../lib/firebase'
import { requestLink } from '../lib/requests.mjs'
export function DeviceAlerts() {
  const { currentUser } = useAuth(),
    [msg, set] = useState('')
  async function change(enable) {
    try {
      if (!(
        'serviceWorker' in navigator &&
        'PushManager' in window &&
        'Notification' in window
      ))
        return set(
          'Use a browser with push support. On iPhone, add this app to the Home Screen and open it there.',
        )
      if (enable && (await Notification.requestPermission()) !== 'granted')
        return set('Allow notifications for this site in your device settings.')
      const call = async (data) => {
        const res = await fetch('/api/device', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + (await currentUser.getIdToken()),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(data),
        })
        if (!res.ok) throw new Error()
        return res.json()
      }
      await navigator.serviceWorker.register('/request-alerts.js')
      const { pushManager } = await navigator.serviceWorker.ready
      let sub = await pushManager.getSubscription()
      if (enable) {
        if (!sub) {
          const { publicKey } = await call({ action: 'key' })
          sub = await pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: publicKey,
          })
        }
        await call({ action: 'enable', subscription: sub })
        set('Website request alerts enabled on this device.')
      } else {
        if (sub) {
          await call({ action: 'remove', subscription: sub })
          await sub.unsubscribe()
        }
        set('Background alerts disabled on this device.')
      }
    } catch {
      set(
        'Could not update push alerts. Check owner access and browser permission.',
      )
    }
  }
  return (
    <div className="space-y-2">
      <p>
        In-app reminders are automatic. Enable background alerts once per
        personal device, including when signed out. Customer details stay inside
        the CRM.
      </p>
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" onClick={() => change(true)}>
          Enable request alerts
        </button>
        <button className="btn-secondary" onClick={() => change(false)}>
          Disable on this device
        </button>
      </div>
      <p role="status">{msg}</p>
    </div>
  )
}
export default function RequestAlerts() {
  const { userRole } = useAuth(),
    navigate = useNavigate(),
    [alerts, show] = useState([]),
    [error, set] = useState('')
  useEffect(() => {
    if (!['owner', 'admin'].includes(userRole)) return
    return onSnapshot(
      query(collection(db, 'leadAlerts'), where('status', '==', 'new')),
      { includeMetadataChanges: true },
      (snap) => {
        if (snap.metadata.fromCache) return
        show(
          snap.docs
            .map((d) => ({ ...d.data(), id: d.id }))
            .filter((a) => a.popupVersion === 1 && !a.openedAt && a.customerId)
            .sort((a, b) => b.createdAt?.seconds - a.createdAt?.seconds),
        )
      },
      () => set('Request notifications unavailable. Check Today.'),
    )
  }, [userRole])
  const selected = new URLSearchParams(window.location.search).get('request')
  const item = alerts[0]
  const viewing = item?.eventId && item.eventId === selected
  if (!item) return error ? <p role="alert">{error}</p> : null
  async function open(view) {
    try {
      await updateDoc(doc(db, 'leadAlerts', item.id), {
        openedAt: serverTimestamp(),
        ...(view && viewing
          ? { status: 'contacted', contactedAt: serverTimestamp() }
          : {}),
      })
    } catch {
      set('Could not dismiss. Try again.')
    }
    if (view && !viewing) navigate(requestLink(item))
  }
  return (
    <aside
      role="alert"
      className="fixed z-[100] bottom-20 md:bottom-6 right-4 w-[min(24rem,calc(100vw-2rem))] bg-slate-950 border border-cyan-400 shadow-2xl rounded-2xl p-5 text-white space-y-3"
    >
      <p className="page-eyebrow">{alerts.length} new · update CRM</p>
      <strong>
        Inquiry saved{' '}
        {item.photoCount ? 'with ' + item.photoCount + ' photo(s)' : ''}
      </strong>
      <p className="text-sm text-slate-300">
        Review the customer’s request and set the next step.
      </p>
      <div className="flex gap-2">
        <button className="btn-primary" onClick={() => open(true)}>
          {viewing ? 'Mark contacted' : 'Open profile'}
        </button>
        <button className="btn-secondary" onClick={() => open(false)}>
          Keep in Today
        </button>
      </div>
      {error}
    </aside>
  )
}
