import { requestLink } from '../lib/requests.mjs'
import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import {
  runTransaction,
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore'
import { db } from '../lib/firebase'
import { BRAND } from '../lib/brand'
import { useAuth } from '../contexts/AuthContext'
import {
  account,
  analyze,
  balance,
  collected,
  matchContact,
  message,
  name,
  paid,
  plus,
  today,
  segments,
} from '../lib/growth.mjs'
import PageHeader from '../components/PageHeader'

const sum = (list, fn) => list.reduce((a, x) => a + Number(fn(x) || 0), 0)
const usd = (n) =>
  n == null
    ? '—'
    : n.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '—')
const inputs = {
  customers: 'customers',
  invoices: 'invoices',
  services: 'serviceRecords',
  leadAlerts: 'leadAlerts',
  commercial: 'commercialAccounts',
  settings: 'settings',
}
function Performance({ model, spend, save }) {
  const { bills, rows, jobs, queue } = model
  const sales = bills.filter(paid),
    buyers = rows.filter((r) => r.receipts.some(paid))
  const matched = jobs
    .map((s) => ({
      ...s,
      bill: sales.find(
        (i) => i.id === s.invoiceId || i.serviceRecordId === s.id,
      ),
    }))
    .filter((s) => s.bill)
  function unit(field, scale = 1) {
    const sample = matched.filter((s) => s[field] > 0)
    return sample.length
      ? usd(
          (scale * sum(sample, (s) => s.bill.total)) /
            sum(sample, (s) => s[field]),
        )
      : '—'
  }
  const sources = new Map()
  for (const r of rows) {
    const key =
      r.p.source || r.c.referralSource || r.c.leadSource || 'Unattributed'
    const a = sources.get(key) || { total: 0, buyers: 0, cash: 0 }
    a.total++
    if (r.receipts.some(paid)) a.buyers++
    a.cash += r.amount
    sources.set(key, a)
  }
  const web = rows.filter(
    (r) =>
      r.c.leadSource?.includes?.('website') ||
      r.c.latestWebsiteEvent ||
      r.c.source === 'website',
  )
  const expenses = matched.filter((s) => s.costRecorded)
  const values = {
    Collected: usd(sum(bills, collected)),
    'Open balances': usd(sum(bills, balance)),
    'Average paid invoice': usd(
      sales.length ? sum(sales, collected) / sales.length : null,
    ),
    'Repeat buyers': pct(
      buyers.filter((r) => r.receipts.filter(paid).length > 1).length,
      buyers.length,
    ),
    'Avg. collected per buyer': usd(
      buyers.length ? sum(buyers, (r) => r.amount) / buyers.length : null,
    ),
    Discounts:
      usd(sum(bills, (i) => i.discountAmount)) +
      ' · ' +
      pct(
        sum(bills, (i) => i.discountAmount),
        sum(bills, (i) => i.subtotal),
      ),
    'Courtesy work': usd(sum(jobs, (s) => s.comp)),
    'Jobs with repairs': pct(
      jobs.filter(
        (s) => s.repairs || s.lineItems?.some((l) => /repair/i.test(l.type)),
      ).length,
      jobs.length,
    ),
    'Revenue per blade': unit('bladeCount'),
    'Revenue per hour': unit('minutes', 60),
    'Revenue per mile': unit('miles'),
    'Collected less recorded costs': usd(
      expenses.length ? sum(expenses, (s) => s.bill.total - s.cost) : null,
    ),
    'Monthly agreements': usd(
      sum(
        rows.filter((r) => r.p.member || r.p.recurring),
        (r) => r.p.monthly,
      ),
    ),
    'Next 30 days · potential': usd(
      sum(
        queue.filter((r) => r.due >= today() && r.due < plus(today(), 30)),
        (r) => r.estimate,
      ),
    ),
    'Website contacts converted': pct(
      web.filter((r) => r.receipts.some(paid)).length,
      web.length,
    ),
    'Blended cost per buyer': usd(
      spend != null && buyers.length ? spend / buyers.length : null,
    ),
  }
  return (
    <section className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {Object.entries(values).map(([k, v]) => (
          <div className="surface-card p-4" key={k}>
            <small className="text-slate-400">{k}</small>
            <p className="text-xl font-semibold">{v}</p>
          </div>
        ))}
      </div>
      <p className="text-sm text-slate-400">
        All recorded history. Unit rates use paid jobs with that measurement.
        Potential assumes one average paid visit per scheduled contact. Gift
        balances are tracked separately.
      </p>
      <form
        className="flex flex-wrap gap-3 items-end"
        onSubmit={(e) => {
          e.preventDefault()
          save({ spend: Number(e.target.elements.spend.value) })
        }}
      >
        <label>
          Lifetime acquisition spend ($)
          <input
            className="field w-full"
            type="number"
            name="spend"
            min="0"
            step=".01"
            required
            defaultValue={spend}
          />
        </label>
        <button className="btn-secondary">Update</button>
      </form>
      <h2>Acquisition source · buyers / contacts · collected</h2>
      {[...sources].map(([k, a]) => (
        <div
          key={k}
          className="flex justify-between border-b border-slate-800 py-2"
        >
          <span>{k}</span>
          <span>
            {a.buyers} / {a.total} · {usd(a.cash)}
          </span>
        </div>
      ))}
    </section>
  )
}
export default function Marketing() {
  const { currentUser, userRole } = useAuth()
  const [data, setData] = useState({}),
    [notice, set] = useState(''),
    [kind, select] = useState('return'),
    [tab, open] = useState('Today'),
    [error, fail] = useState(false)
  const [day, refresh] = useState(today)
  useEffect(() => {
    const timer = setInterval(() => refresh(today()), 60000)
    const off = Object.entries(inputs).map(([key, col]) =>
      onSnapshot(
        collection(db, col),
        (s) =>
          setData((d) => ({
            ...d,
            [key]: s.docs.map((x) => ({ ...x.data(), id: x.id })),
          })),
        () => fail(true),
      ),
    )
    return () => {
      clearInterval(timer)
      off.forEach((f) => f())
    }
  }, [])
  if (error)
    return (
      <p role="alert">
        Couldn’t load the full customer history. Check staff access before
        continuing.
      </p>
    )
  if (Object.keys(data).length !== Object.keys(inputs).length)
    return <p role="status">Checking service history…</p>
  const model = analyze(data, day),
    { rows, due, queue, leads, unlinked, businesses, conflicts, bills, jobs } =
      model
  const config = data.settings.find((s) => s.id === 'outreach') || {}
  const owner = ['admin', 'owner'].includes(userRole)
  async function commit(write) {
    const batch = writeBatch(db)
    try {
      write(batch)
      await batch.commit()
      set('Saved. No messages sent.')
    } catch {
      set('Could not save. Check your permissions and connection.')
    }
  }
  const save = (patch) =>
    commit((b) =>
      b.set(doc(db, 'settings', 'outreach'), patch, { merge: true }),
    )
  function task(r, patch) {
    if (!r.job) return
    commit((b) => {
      b.set(
        doc(db, 'settings', 'growth-' + r.c.id),
        { task: { service: r.job.id, ...patch } },
        { mergeFields: ['task'] },
      )
      b.set(doc(collection(db, 'customerEvents')), {
        customerId: r.c.id,
        eventType: 'follow_up_updated',
        actorUserId: currentUser.uid,
        metadata: patch,
        createdAt: serverTimestamp(),
      })
    })
  }
  const audience = due.filter(
    (r) =>
      r.job &&
      (kind === 'return' ||
        (kind === 'club' &&
          r.receipts.filter(paid).length >= 2 &&
          ['home', 'avid', 'occasional'].includes(r.key) &&
          !r.p.member) ||
        (kind === 'overnight' &&
          ['chef', 'volume', 'restaurant', 'catering'].includes(r.key))),
  )
  const orphans = bills.filter(
    (i) =>
      i.customerId &&
      !jobs.some((s) => s.invoiceId === i.id || i.serviceRecordId === s.id),
  )
  async function confirmVisit(i, date) {
    if (!date || date > day || !i.customerId || !paid(i)) return
    const ref = doc(db, 'invoices', i.id),
      jobRef = doc(db, 'serviceRecords', 'history-' + i.id)
    try {
      await runTransaction(db, async (tx) => {
        const invoice = (await tx.get(ref)).data()
        if (
          !invoice ||
          invoice.customerId !== i.customerId ||
          invoice.serviceRecordId ||
          !paid(invoice) ||
          (await tx.get(jobRef)).exists
        )
          throw new Error()
        const c = rows.find((r) => r.c.id === i.customerId)
        if (!c || c.visits.some((v) => v.serviceDate === date))
          throw new Error()
        tx.set(jobRef, {
          historical: true,
          customerId: i.customerId,
          invoiceId: i.id,
          invoiceNumber: i.invoiceNumber || '',
          serviceDate: date,
          status: 'paid',
          paymentStatus: 'paid',
          reviewStatus: 'requested',
          reviewChannel: 'invoice_qr',
          lineItems: i.items || [],
          total: invoice.total,
          amountPaid: invoice.total,
          balanceDue: 0,
          createdAt: serverTimestamp(),
        })
        tx.update(ref, { serviceRecordId: jobRef.id, serviceDate: date })
      })
      set('Historical visit linked. No new payment or text.')
    } catch {
      set(
        'Check the customer, date and existing visits. No history was changed.',
      )
    }
  }
  const zones = new Map()
  for (const r of queue.filter((x) => x.due <= plus(day, 7))) {
    const zip = String(r.c.address || '').match(/\b\d{5}\b/)?.[0]
    if (zip) zones.set(zip, [...(zones.get(zip) || []), name(r.c)])
  }
  function contact(c) {
    return c ? (
      <Link className="text-cyan-200 font-semibold" to={'/customer/' + c.id}>
        {name(c) || 'Unnamed'} · {c.phone || c.email}
      </Link>
    ) : (
      <span>Missing customer</span>
    )
  }
  function card(r) {
    return (
      <article
        className="surface-card p-4 flex flex-wrap items-center gap-3"
        key={r.c.id}
      >
        <div className="flex-1 min-w-48">
          {contact(r.c)}
          <p className="text-sm">
            {r.due} · {segments[r.key][0]} · {usd(r.estimate)} avg.
          </p>
          <small>
            {r.p.member
              ? 'Member check-in'
              : r.p.recurring
                ? 'Check agreement'
                : r.job?.scheduleReason || r.plan.reason}{' '}
            · {r.block || 'Eligible for preview'}
          </small>
        </div>
        <Link className="btn-primary" to={'/field?customer=' + r.c.id}>
          New service
        </Link>
        {owner && r.job && (
          <>
            <button
              className="btn-secondary"
              onClick={() => task(r, { until: plus(day, 7) })}
            >
              +7 days
            </button>
            <button
              className="btn-secondary"
              onClick={() => task(r, { done: true })}
            >
              Handled
            </button>
          </>
        )}
      </article>
    )
  }
  return (
    <main className="max-w-6xl mx-auto p-4 md:p-8 space-y-5">
      <PageHeader
        eyebrow="Grow"
        title="Marketing & retention"
        description="Review exceptions, plan the next visit and track what brings customers back."
      />
      <div className="flex flex-wrap gap-2">
        {['Today', 'Campaigns', 'Performance', 'Reconciliation'].map((v) => (
          <button
            key={v}
            onClick={() => {
              open(v)
              set('')
            }}
            className={v === tab ? 'btn-primary' : 'btn-secondary'}
          >
            {v}
          </button>
        ))}
      </div>
      <p role="status" className="text-cyan-200">
        {notice}
      </p>
      {tab === 'Today' && (
        <>
          <div className="surface-card p-5">
            <p className="page-eyebrow">{day} · Miami</p>
            <h2 className="mt-2 text-2xl font-semibold">
              {due.length} check-ins · {leads.length} new inquiries
            </h2>
            <p className="mt-2">
              {usd(sum(due, (r) => r.estimate))} possible repeat work ·{' '}
              <Link to="/invoices" className="text-cyan-300">
                {usd(sum(bills, balance))} outstanding
              </Link>
            </p>
          </div>
          {[...zones]
            .filter(([, list]) => list.length > 1)
            .map(([zip, list]) => (
              <p key={zip}>
                Combine pickups near {zip} this week · {list.join(', ')}
              </p>
            ))}
          <details>
            <summary className="cursor-pointer">
              New website inquiries ({leads.length})
            </summary>
            {leads.map((l) => (
              <div key={l.id} className="flex flex-wrap justify-between py-2">
                {l.customerId && (
                  <Link className="btn-secondary" to={requestLink(l)}>
                    Open request
                  </Link>
                )}
                {l.source === 'inbound_sms'
                  ? l.phone
                  : contact(data.customers.find((c) => c.id === l.customerId))}
                <button
                  className="btn-secondary"
                  onClick={() =>
                    commit((b) =>
                      b.update(doc(db, 'leadAlerts', l.id), {
                        status: 'contacted',
                        contactedAt: serverTimestamp(),
                      }),
                    )
                  }
                >
                  Mark contacted
                </button>
              </div>
            ))}
          </details>
          {due.map(card)}
          <details>
            <summary className="cursor-pointer">
              Upcoming ({queue.length - due.length})
            </summary>
            {queue.filter((r) => r.due > day).map(card)}
          </details>
        </>
      )}
      {tab === 'Campaigns' && (
        <>
          <div className="surface-card p-5 space-y-4">
            <p className="page-eyebrow">Preview · no bulk send</p>
            <select
              aria-label="Campaign"
              className="field w-full"
              value={kind}
              onChange={(e) => select(e.target.value)}
            >
              <option value="return">Return visit</option>
              <option value="club">Miami Knife Club · repeat households</option>
              <option value="overnight">
                Sharp After Dark · professional kitchens
              </option>
            </select>
            <p className="rounded-xl bg-slate-950 p-4">
              {message(kind, BRAND)}
            </p>
            <p>
              {audience.filter((r) => !r.block).length} eligible before carrier
              checks · {audience.filter((r) => r.block).length} held
            </p>
            <p className="text-sm text-slate-400">
              Only due visits appear. Invoice QR requests never trigger a second
              text. Members and recurring accounts stay on personal schedules.
            </p>
          </div>
          {audience.map((r) => (
            <article className="surface-card p-4 space-y-2" key={r.c.id}>
              {contact(r.c)}
              <p>
                {r.due} · {r.block || 'Ready for approval'}
              </p>
              {owner && !r.block && (
                <button
                  className="btn-secondary"
                  onClick={() =>
                    commit((b) =>
                      b.set(
                        doc(db, 'settings', 'growth-' + r.c.id),
                        {
                          approval:
                            r.p.approval?.service === r.job.id
                              ? null
                              : {
                                  service: r.job.id,
                                  kind,
                                  day: r.due,
                                  body: message(kind, BRAND),
                                  by: currentUser.uid,
                                  at: serverTimestamp(),
                                },
                        },
                        { merge: true },
                      ),
                    )
                  }
                >
                  {r.p.approval?.service === r.job.id
                    ? 'Cancel ' + r.p.approval.kind + ' approval'
                    : 'Approve draft for scheduled delivery'}
                </button>
              )}
            </article>
          ))}
          <details>
            <summary className="cursor-pointer">Scheduling and replies</summary>
            <p>
              Delivery requires a configured sender, confirmed opt-out routing
              and server activation. Approved messages expire after seven days.
              See Activity for outcomes.
            </p>
            {data.settings
              .filter((s) => s.id.startsWith('reply-'))
              .sort((a, b) => b.at.seconds - a.at.seconds)
              .slice(0, 25)
              .map((s) => (
                <p key={s.id} className="py-2">
                  {s.from} · {s.body}
                </p>
              ))}
          </details>
        </>
      )}
      {tab === 'Performance' && (
        <Performance model={model} spend={config.spend} save={save} />
      )}
      {tab === 'Reconciliation' && (
        <>
          <p>
            Only confirmed links change saved records. No historical messages or
            automatic merges.
          </p>
          <h2>Commercial customers missing accounts ({businesses.length})</h2>
          {businesses.map((c) => (
            <div key={c.id}>
              {contact(c)}{' '}
              <button
                className="btn-secondary"
                onClick={() =>
                  commit((b) =>
                    b.set(
                      doc(db, 'commercialAccounts', 'service-' + c.id),
                      account(c, serverTimestamp()),
                    ),
                  )
                }
              >
                Add account
              </button>
            </div>
          ))}
          <h2>Invoices missing customer links ({unlinked.length})</h2>
          {unlinked.map((i) => (
            <form
              className="flex flex-wrap gap-2"
              key={i.id}
              onSubmit={(e) => {
                e.preventDefault()
                const id = e.target.elements.person.value
                commit((b) =>
                  b.update(doc(db, 'invoices', i.id), { customerId: id }),
                )
              }}
            >
              <span>
                {i.invoiceNumber} · {i.businessName || i.customerName} ·{' '}
                {usd(Number(i.total || 0))}
              </span>
              <select
                required
                name="person"
                className="field max-w-full"
                defaultValue={matchContact(i, data.customers)?.id || ''}
              >
                <option value="">Choose a customer</option>
                {rows.map((r) => (
                  <option key={r.c.id} value={r.c.id}>
                    {name(r.c)} {r.c.phone}
                  </option>
                ))}
              </select>
              <button className="btn-secondary">Link</button>
            </form>
          ))}
          <details>
            <summary>
              Check zero totals ({bills.filter((i) => !Number(i.total)).length})
            </summary>
            {bills
              .filter((i) => !Number(i.total))
              .map((i) => (
                <p key={i.id}>
                  {i.invoiceNumber} · {i.businessName || i.customerName}
                </p>
              ))}
          </details>
          <details>
            <summary>
              Possible duplicates or incomplete contacts ({conflicts.length})
            </summary>
            {conflicts.map((r) => (
              <p key={r.c.id}>{contact(r.c)}</p>
            ))}
          </details>
          <details>
            <summary>
              Standalone invoices without a completed service ({orphans.length})
            </summary>
            {orphans.map((i) => (
              <form
                className="flex flex-wrap gap-2 my-3"
                key={i.id}
                onSubmit={(e) => {
                  e.preventDefault()
                  confirmVisit(i, e.target.elements.visit.value)
                }}
              >
                {i.invoiceNumber} · {i.businessName || i.customerName} ·{' '}
                {usd(Number(i.total || 0))}
                {paid(i) && !i.serviceRecordId && (
                  <>
                    <input
                      required
                      aria-label="Confirmed service date"
                      name="visit"
                      className="field"
                      type="date"
                      max={day}
                      defaultValue={i.serviceDate || ''}
                    />
                    <button className="btn-secondary">
                      Confirm historical visit
                    </button>
                  </>
                )}
              </form>
            ))}
          </details>
        </>
      )}
    </main>
  )
}
