import { useState } from 'react'
import { Link } from 'react-router-dom'
import { doc, serverTimestamp, setDoc } from 'firebase/firestore'
import { db } from '../lib/firebase'
import { useAuth } from '../contexts/AuthContext'
import { requestLink } from '../lib/requests.mjs'
import {
  history,
  outcomes,
  templates,
  groups,
  titles,
  campaignId,
  relevantInquiry,
} from '../lib/inquiries.mjs'
import { plus, segments, permissionBlock } from '../lib/growth.mjs'

const colors = {
  served: 'text-emerald-300',
  no: 'text-rose-300',
  unknown: 'text-slate-300',
  linked: 'text-cyan-300',
  check: 'text-amber-300',
  excluded: 'text-slate-500',
  booked: 'text-violet-300',
}
const monthTitle = (m) =>
  m
    ? new Date(m + '-01T12:00Z').toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : 'Undated'
function Program({ group, config, owner, day }) {
  const { currentUser } = useAuth()
  const keys = groups[group]
  const [copy, edit] = useState(() =>
    Object.fromEntries(keys.map((k) => [k, config?.copy?.[k] || templates[k]])),
  )
  const [notice, set] = useState('')
  const active = config?.approvedBy && config.paused === false
  const dirty = keys.some((k) => copy[k] !== config?.copy?.[k])
  async function save(approve) {
    if (
      approve &&
      !window.confirm(
        'Approve this exact sequence for eligible contacts starting tomorrow? Delivery also requires an enabled and verified sender.',
      )
    )
      return
    try {
      await setDoc(doc(db, 'settings', campaignId(group)), {
        copy,
        approvedCopy: approve ? copy : null,
        approvedBy: approve ? currentUser.uid : null,
        approvedAt: approve ? serverTimestamp() : null,
        paused: !approve,
        starts: approve ? plus(day, 1) : null,
      })
      set(
        approve
          ? 'Approved for tomorrow, subject to sender configuration.'
          : 'Saved and paused.',
      )
    } catch {
      set('Could not save. Check your owner access.')
    }
  }
  return (
    <details className="surface-card p-5 space-y-4">
      <summary className="cursor-pointer font-semibold">
        {
          {
            returns: 'Post-service check-ins',
            conversion: 'Unbooked inquiries',
            reactivation: 'Older inquiries',
          }[group]
        }{' '}
        · {active ? 'Approved' : 'Draft · paused'}
      </summary>
      {group === 'returns' ? (
        <>
          <p>
            One check-in on the scheduled date. Custom dates override the
            learned interval and defaults. Recurring agreements and club members
            stay on personal schedules.
          </p>
          <div className="grid sm:grid-cols-2 gap-2">
            {Object.values(segments).map(([label, n]) => (
              <p key={label}>
                {label} · {n} days
              </p>
            ))}
          </div>
        </>
      ) : (
        <p>
          {group === 'conversion'
            ? 'For new sharpening and booking requests after approval. Each later step requires the preceding text to have been submitted. A reply, booking or service stops the sequence.'
            : 'One message only. Confirm that a request at least 14 days old was never serviced, then choose it individually in the calendar. No automatic backlog.'}
        </p>
      )}
      {keys.map((k) => (
        <label key={k} className="block">
          {titles[k]} · {copy[k].length} characters
          <textarea
            className="field w-full min-h-28"
            disabled={!owner}
            value={copy[k]}
            onChange={(e) => edit({ ...copy, [k]: e.target.value })}
          />
        </label>
      ))}
      {owner && (
        <div className="flex gap-2 flex-wrap">
          <button className="btn-secondary" onClick={() => save(false)}>
            {active ? 'Pause and save' : 'Save draft'}
          </button>
          <button
            className="btn-primary"
            disabled={
              (active && !dirty) ||
              keys.some(
                (k) =>
                  copy[k].length > 480 ||
                  !copy[k].includes('Miami Knife Guy') ||
                  !copy[k].includes('Reply STOP to opt out.'),
              )
            }
            onClick={() => save(true)}
          >
            Approve sequence
          </button>
        </div>
      )}
      <p role="status">{notice}</p>
    </details>
  )
}
export function Programs({ data, owner, day }) {
  return (
    <section className="space-y-3">
      <h2 className="text-xl font-semibold">Automated follow-ups</h2>
      <p className="text-sm text-slate-400">
        Daily at 11 am Eastern in winter and noon in summer. Each sequence
        requires approval and a verified sender. Documented SMS permission is
        required. Saving edits pauses the sequence.
      </p>
      {Object.keys(groups).map((g) => {
        const config = data.settings.find((s) => s.id === campaignId(g))
        return (
          <Program
            key={g + JSON.stringify(config?.copy)}
            group={g}
            config={config}
            day={day}
            owner={owner}
          />
        )
      })}
    </section>
  )
}
export default function InquiryCalendar({ data, day, owner }) {
  const { currentUser } = useAuth()
  const { items, controls } = history(data, day)
  const months = [...new Set(items.map((e) => e.date.slice(0, 7)))]
    .sort()
    .reverse()
  const [mode, choose] = useState('all'),
    [focus, select] = useState(''),
    [filter, change] = useState(''),
    [search, find] = useState(''),
    [notice, set] = useState('')
  const subset = items.filter(
    (e) =>
      (mode === 'all' || e.date.slice(0, 7) === mode) &&
      (!filter || filter === e.status) &&
      [e.label, e.row?.c.phone, e.a.serviceType, e.a.source]
        .join(' ')
        .toLowerCase()
        .includes(search.toLowerCase()),
  )
  const shown = subset.filter((e) => !focus || e.date === focus)
  const old = controls.get(campaignId('reactivation'))
  async function record(e, patch) {
    try {
      await setDoc(doc(db, 'settings', 'inquiry-' + e.a.id), {
        outcome: e.override.outcome || '',
        revisit: null,
        ...patch,
        by: currentUser.uid,
        at: serverTimestamp(),
      })
      set('Saved. No message sent.')
    } catch {
      set('Unable to record outcome. Check owner access.')
    }
  }
  if (data.partial)
    return (
      <p role="alert">History unavailable. Reload before reviewing outcomes.</p>
    )
  return (
    <section className="space-y-4">
      <div className="surface-card p-5 space-y-4">
        <div className="flex flex-wrap gap-3 justify-between">
          <div>
            <p className="page-eyebrow">Miami time · {items.length} records</p>
            <h2 className="text-2xl font-semibold">Inquiry calendar</h2>
          </div>
          <select
            className="field"
            aria-label="Calendar month"
            value={mode}
            onChange={(e) => {
              choose(e.target.value)
              select('')
            }}
          >
            <option value="all">All months</option>
            {months.map((m) => (
              <option key={m} value={m}>
                {monthTitle(m)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => {
              change('')
              select('')
              find('')
              choose('all')
            }}
            className="btn-secondary"
          >
            Reset
          </button>
          {Object.entries(outcomes).map(([k, v]) => (
            <button
              key={k}
              aria-pressed={filter === k}
              className={
                'rounded-xl border px-3 py-2 text-sm ' +
                colors[k] +
                (filter === k ? ' border-cyan-300' : ' border-slate-700')
              }
              onClick={() => {
                change(filter === k ? '' : k)
                select('')
              }}
            >
              {v} ·{' '}
              {
                items.filter(
                  (x) =>
                    x.status === k &&
                    (mode === 'all' || mode === x.date.slice(0, 7)),
                ).length
              }
            </button>
          ))}
        </div>
        <p className="text-sm text-slate-400">
          Serviced means a direct link or a confirmed outcome. Service found
          means the same profile had a completed job within 30 days, assigned to
          the most recent matching inquiry. Each job is counted once. Missing
          records alone never confirm a lost sale.
        </p>
        <input
          className="field w-full"
          placeholder="Find a customer, phone or source"
          value={search}
          onChange={(e) => {
            find(e.target.value)
            select('')
          }}
        />
        <p role="status">{notice}</p>
      </div>
      {months
        .filter(
          (m) =>
            (mode === 'all' || mode === m) &&
            shown.some((x) => x.date.slice(0, 7) === m),
        )
        .map((m) => {
          const entries = shown.filter((e) => e.date.slice(0, 7) === m)
          const start = m ? new Date(m + '-01T12:00Z') : null
          const count = m
            ? new Date(
                Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0),
              ).getUTCDate()
            : 0
          return (
            <section className="surface-card p-4 space-y-3" key={m}>
              <div className="flex gap-3 items-center">
                <h3 className="text-xl font-semibold">
                  {monthTitle(m)} · {entries.length}
                </h3>
                {focus && (
                  <button className="btn-secondary" onClick={() => select('')}>
                    Clear day
                  </button>
                )}
              </div>
              {m && (
                <div className="grid grid-cols-7 gap-1">
                  {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
                    <span
                      key={d}
                      className="text-center text-xs text-slate-400"
                    >
                      {d}
                    </span>
                  ))}
                  {Array.from({ length: count }, (_, i) => {
                    const d = m + '-' + String(i + 1).padStart(2, '0'),
                      list = subset.filter((e) => e.date === d)
                    return (
                      <button
                        type="button"
                        key={d}
                        aria-label={d + ' · ' + list.length + ' records'}
                        disabled={!list.length}
                        style={
                          i ? {} : { gridColumnStart: start.getUTCDay() + 1 }
                        }
                        className={
                          'rounded-lg p-1 min-h-12 text-sm ' +
                          (d === focus
                            ? 'bg-sky-900'
                            : list.length
                              ? 'bg-slate-800'
                              : 'text-slate-500')
                        }
                        onClick={() => select(focus === d ? '' : d)}
                      >
                        {i + 1}
                        <span className="flex flex-wrap justify-center gap-1">
                          {Object.keys(outcomes).map((k) => {
                            const n = list.filter((e) => e.status === k).length
                            return n ? (
                              <small
                                key={k}
                                className={colors[k]}
                                title={outcomes[k]}
                              >
                                {n}
                              </small>
                            ) : null
                          })}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
              {entries.map((e) => {
                const { a, label, row, date, status, visit, override } = e
                const canReactivate =
                  status === 'no' &&
                  relevantInquiry(a) &&
                  items.find((x) => x.row === row) === e &&
                  date &&
                  plus(date, 14) <= day &&
                  row &&
                  !row.visits.length &&
                  !row.receipts.length &&
                  !e.conflict &&
                  !e.ignore &&
                  !a.synthetic &&
                  !permissionBlock(row.c, row.p, data.customers) &&
                  old?.approvedBy &&
                  !old.paused
                return (
                  <article
                    key={a.id}
                    className="border-t border-slate-800 pt-3 flex flex-wrap gap-3 justify-between items-center"
                  >
                    <div className="min-w-0 flex-1 basis-60">
                      <p className="text-xs text-slate-400">
                        {date || 'Date missing'}{' '}
                        {a.createdAt?.seconds
                          ? new Date(
                              a.createdAt.seconds * 1000,
                            ).toLocaleTimeString('en-US', {
                              timeZone: 'America/New_York',
                              hour: 'numeric',
                              minute: '2-digit',
                            })
                          : ''}{' '}
                        ·{' '}
                        {String(
                          a.serviceType || a.source || a.eventType || 'Inquiry',
                        ).replaceAll('_', ' ')}
                      </p>
                      {row ? (
                        <Link
                          className="text-cyan-200 font-semibold"
                          to={requestLink(a)}
                        >
                          {label}
                        </Link>
                      ) : (
                        <strong>{label}</strong>
                      )}
                      <p className={colors[status]}>
                        {outcomes[status]}{' '}
                        {visit ? ' · ' + visit.serviceDate : ''}
                      </p>
                      {override.outcome === 'check' && (
                        <small>Manual review required · outreach held</small>
                      )}
                      {override.revisit && (
                        <small>One-time check · {override.revisit}</small>
                      )}
                    </div>
                    {owner && !visit?.sourceEvent && (
                      <select
                        aria-label={'Outcome for ' + label}
                        className="field max-w-full"
                        value={override.outcome || ''}
                        onChange={(ev) =>
                          record(e, { outcome: ev.target.value })
                        }
                      >
                        <option value="">Automatic</option>
                        {['served', 'no', 'check', 'booked', 'excluded'].map(
                          (k) => (
                            <option value={k} key={k}>
                              {outcomes[k]}
                            </option>
                          ),
                        )}
                      </select>
                    )}
                    {canReactivate && (
                      <button
                        className="btn-secondary"
                        onClick={() =>
                          record(e, {
                            revisit: override.revisit ? null : plus(day, 1),
                          })
                        }
                      >
                        {override.revisit ? 'Cancel' : 'Queue for tomorrow'}
                      </button>
                    )}
                  </article>
                )
              })}
            </section>
          )
        })}
      {!shown.length && <p>No matching inquiries.</p>}
    </section>
  )
}
