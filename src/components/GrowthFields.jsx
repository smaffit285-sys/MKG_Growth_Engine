import { useState } from 'react'
import {
  doc,
  serverTimestamp,
  writeBatch,
  collection,
} from 'firebase/firestore'
import { db } from '../lib/firebase'
import { segments, phone, today } from '../lib/growth.mjs'
import { useAuth } from '../contexts/AuthContext'
import { useProfile } from '../lib/useProfile'
export function Segment({ value, change }) {
  return (
    <label>
      Usage
      <select
        className="field w-full"
        value={value || ''}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">Automatic</option>
        {Object.entries(segments).map(([k, [label, d]]) => (
          <option key={k} value={k}>
            {label} · {d} days
          </option>
        ))}
      </select>
    </label>
  )
}
export function Profile({ id, customer, services }) {
  const p = useProfile(id),
    { currentUser } = useAuth(),
    [status, set] = useState('')
  const knives = services.flatMap((s) =>
    (s.knives || []).map((k) => ({
      ...k,
      date: s.serviceDate,
      notes: s.serviceNotes,
    })),
  )
  if (!p) return <p>Checking saved preferences…</p>
  async function save(e) {
    e.preventDefault()
    const f = new FormData(e.currentTarget),
      data = {
        mobile: phone(customer.phone),
        actor: currentUser.uid,
        updatedAt: serverTimestamp(),
      }
    for (const key of [
      'segment',
      'interval',
      'evidence',
      'preferences',
      'occupation',
      'channel',
      'method',
      'monthly',
      'agreement',
      'source',
    ])
      data[key] = String(f.get(key) || '').trim()
    for (const key of [
      'stop',
      'paused',
      'booked',
      'marketing',
      'transactional',
      'recurring',
      'member',
      'exclude',
      'reviewed',
    ])
      data[key] = f.has(key)
    if (data.stop) {
      data.marketing = false
      data.transactional = false
    }
    if (
      (data.marketing || data.transactional) &&
      (!data.evidence || data.mobile.length !== 10)
    )
      return set(
        'Record the signed permission source, scope and date for a valid mobile number.',
      )
    data.consentAt =
      data.marketing || data.transactional
        ? p.mobile === data.mobile &&
          p.evidence === data.evidence &&
          p.marketing === data.marketing &&
          p.transactional === data.transactional
          ? p.consentAt || serverTimestamp()
          : serverTimestamp()
        : null
    const batch = writeBatch(db)
    batch.set(doc(db, 'settings', 'growth-' + id), data, { merge: true })
    batch.set(doc(collection(db, 'customerEvents')), {
      customerId: id,
      eventType: 'preferences_saved',
      metadata: data,
      createdAt: serverTimestamp(),
    })
    try {
      await batch.commit()
      set('Saved')
    } catch {
      set('Could not save. Owner or admin access required.')
    }
  }
  return (
    <div className="surface-card p-5 space-y-4 text-sm">
      <details>
        <summary className="cursor-pointer text-cyan-200">
          Service preferences & messaging
        </summary>
        <form onSubmit={save} className="grid gap-3 sm:grid-cols-2 mt-4">
          <label>
            Usage
            <select
              className="field w-full"
              name="segment"
              defaultValue={p.segment}
            >
              <option value="">Automatic</option>
              {Object.entries(segments).map(([k, [v]]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          {Object.entries({
            interval: 'Custom return interval in days',
            occupation: 'Occupation or business role',
            channel: 'Preferred contact',
            method: 'Pickup, drop-off, mail-in or overnight',
            preferences: 'Care and handling preferences',
            agreement: 'Commercial schedule or terms',
            monthly: 'Contracted monthly amount in dollars',
            source: 'Acquisition source',
          }).map(([k, v]) => (
            <label key={k}>
              {v}
              <input
                className="field w-full"
                name={k}
                defaultValue={p[k]}
                type={['interval', 'monthly'].includes(k) ? 'number' : 'text'}
                min="1"
                step={k === 'monthly' ? '.01' : '1'}
              />
            </label>
          ))}
          {Object.entries({
            member: 'Miami Knife Club member',
            recurring: 'Recurring agreement',
            booked: 'Already booked',
            paused: 'Pause follow-ups',
            exclude: 'Exclude test record',
            reviewed: 'Google review already posted',
            stop: 'Do not text',
            transactional: 'Service SMS permission',
            marketing: 'Written promotional SMS permission',
          }).map(([k, v]) => (
            <label key={k}>
              <input name={k} type="checkbox" defaultChecked={!!p[k]} /> {v}
            </label>
          ))}
          <label className="sm:col-span-2">
            Evidence of permission for {customer.phone || 'this number'} · date,
            scope and source
            <input
              name="evidence"
              className="field w-full"
              defaultValue={p.evidence}
            />
          </label>
          <button className="btn-primary">Save preferences</button>
          <span role="status">{status}</span>
        </form>
      </details>
      <details>
        <summary className="cursor-pointer text-cyan-200">
          Knife history · {new Set(knives.map((k) => k.id)).size} knives
        </summary>
        {knives.map((k) => (
          <div
            className="py-3 border-b border-slate-700"
            key={k.id + k.date + k.work}
          >
            <strong>
              {k.label} · {k.date}
            </strong>
            <p>{k.specs}</p>
            {k.observation&&<p>Photo draft · {k.observation}</p>}
            <p>{k.work || k.notes}</p>
            {['before', 'after'].map(
              (side) =>
                k[side] && (
                  <img
                    className="inline-block w-40 mr-2"
                    alt={side}
                    key={side}
                    src={k[side]}
                  />
                ),
            )}
          </div>
        ))}
      </details>
    </div>
  )
}
export function Details({ form, update, history }) {
  const [err, set] = useState('')
  const knives = form.knives || []
  const previous = [
    ...new Map(
      [...history]
        .reverse()
        .flatMap((s) => (s.knives || []).map((k) => [k.id, k])),
    ).values(),
  ]
  function edit(id, patch) {
    update('knives', (items = []) =>
      items.map((k) => (k.id === id ? { ...k, ...patch } : k)),
    )
  }
  async function photo(file, id, side) {
    if (!file) return
    try {
      const bitmap = await createImageBitmap(file),
        canvas = document.createElement('canvas'),
        scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height))
      canvas.width = bitmap.width * scale
      canvas.height = bitmap.height * scale
      canvas
        .getContext('2d')
        .drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      bitmap.close()
      edit(id, { [side]: canvas.toDataURL('image/jpeg', 0.65) })
      set('')
    } catch {
      set('Choose a smaller JPEG or PNG.')
    }
  }
  return (
    <details className="surface-card p-4 text-sm space-y-3">
      <summary className="cursor-pointer text-cyan-200">
        Optional details · knives, photos, time & travel
      </summary>
      <div className="grid grid-cols-2 gap-3">
        {Object.entries({
          minutes: 'Total minutes',
          miles: 'Round-trip miles',
          cost: 'Direct costs ($)',
          comp: 'Included courtesy work ($)',
        }).map(([k, v]) => (
          <label key={k}>
            {v}
            <input
              className="field w-full"
              type="number"
              min="0"
              step=".01"
              value={form[k] || ''}
              onChange={(e) => update(k, e.target.value)}
            />
          </label>
        ))}
      </div>
      {previous
        .filter((x) => !knives.some((k) => k.id === x.id))
        .map(({ id, label, specs }) => (
          <button
            className="btn-secondary"
            key={id}
            onClick={() => update('knives', [...knives, { id, label, specs }])}
          >
            + {label}
          </button>
        ))}
      {knives.map((k) => (
        <div key={k.id} className="space-y-2">
          {k.observation&&<p>Photo draft · {k.observation} · {k.suggestion}</p>}
          {Object.entries({
            label: 'Maker, model, length',
            specs: 'Steel, geometry, bevel, angle',
            work: 'Damage, work and next maintenance',
          }).map(([field, v]) => (
            <input
              key={field}
              className="field w-full"
              placeholder={v}
              aria-label={v}
              value={k[field] || ''}
              onChange={(e) => edit(k.id, { [field]: e.target.value })}
            />
          ))}
          {['before', 'after'].map((side) => (
            <label key={side} className="block capitalize">
              {side} {k[side] ? '✓' : ''}
              <input
                className="block w-full"
                type="file"
                accept="image/*"
                onChange={(e) => photo(e.target.files[0], k.id, side)}
              />
            </label>
          ))}
          <button
            onClick={() =>
              update(
                'knives',
                knives.filter((x) => x.id !== k.id),
              )
            }
          >
            Remove from visit
          </button>
        </div>
      ))}
      <button
        className="btn-secondary"
        onClick={() =>
          update('knives', [...knives, { id: crypto.randomUUID(), label: '' }])
        }
      >
        + New knife
      </button>
      {err}
      <p>
        Photos are compressed for private service history.{' '}
        {form.serviceDate !== today()
          ? 'Backdated visits won’t send texts.'
          : ''}
      </p>
    </details>
  )
}
