import {
  analyze,
  name,
  norm,
  phone,
  plus,
  today,
  permissionBlock,
  valid,
} from './growth.mjs'

export const templates = {
  home: 'Hi, Sean from Miami Knife Guy here. Are your knives still slicing cleanly? If they need a touch-up, what day works for you? Reply STOP to opt out.',
  pro: "Hi, it's Sean from Miami Knife Guy. How are the knives holding up in your kitchen? Want to arrange the next pickup? Reply STOP to opt out.",
  first:
    "Hi, it's Sean from Miami Knife Guy. Thanks for reaching out. Is there anything you'd like to know before booking? Reply STOP to opt out.",
  photo:
    'Sean at Miami Knife Guy here. Unsure what your knives need? Tell me how many you have and I can help you get started. Reply STOP to opt out.',
  last: 'Sean from Miami Knife Guy here. Still interested in sharpening? Reply with a day that works, or reach out whenever you are ready. Reply STOP to opt out.',
  older:
    "Hi, it's Sean from Miami Knife Guy. You asked about sharpening a while back. Would you still like help with your knives? Reply STOP to opt out.",
}
export const titles = {
  home: 'After service · home',
  pro: 'After service · professional',
  first: 'Inquiry · day 1',
  photo: 'Inquiry · day 4',
  last: 'Inquiry · day 10',
  older: 'Older inquiry · once',
}
export const groups = {
  returns: ['home', 'pro'],
  conversion: ['first', 'photo', 'last'],
  reactivation: ['older'],
}
export const outcomes = {
  served: 'Serviced',
  linked: 'Service found',
  no: 'Not serviced',
  unknown: 'No service on file',
  check: 'Needs review',
  booked: 'Booked',
  excluded: 'Excluded',
}
export function dateOf(t) {
  if (!t) return ''
  const date = new Date(t.seconds != null ? t.seconds * 1000 : t)
  return Number.isFinite(+date) ? today(date) : ''
}
const testRecord = (v) =>
  /\b(test|testing|dummy|demo|sample|coondog|qa|cutover|verification)\b/i.test(
    v,
  )
export function openRequests(data, day = today()) {
  const { items } = history(data, day)
  return items
    .filter(
      (e) => e.a.status === 'new' && ['unknown', 'check'].includes(e.status),
    )
    .map((e) => e.a)
}
export function relevantInquiry(a) {
  const label = [a.serviceType, a.source].join(' ').replaceAll('_', ' ')
  return (
    !/class|course|skills|workshop|gift card|training|lesson|general|club|experience/i.test(
      label,
    ) &&
    /sharpen|knives|repair|restaurant|residential|mail.in|home|commercial|pickup|drop.off|first knife|photo review|service window/i.test(
      label,
    )
  )
}
export function history(data, day = today()) {
  const model = analyze(data, day)
  const controls = new Map((data.settings || []).map((x) => [x.id, x]))
  const alerts = [...(data.leadAlerts || [])]
  const ids = new Set(alerts.map((a) => a.eventId))
  for (const ev of data.events || []) {
    if (
      !ids.has(ev.id) &&
      (['booking_request', 'form_submission', 'referral_request'].includes(
        ev.eventType,
      ) ||
        (ev.eventType === 'chat_turn' &&
          ev.details?.ownerReviewRequired === true))
    )
      alerts.push({
        ...ev,
        id: 'event-' + ev.id,
        eventId: ev.id,
        synthetic: true,
      })
  }
  const items = alerts
    .map((a) => {
      const row = model.rows.find((r) => r.c.id === a.customerId)
      const label =
        name(row?.c || {}) || row?.c.name || a.customerName || 'Unidentified'
      const override = controls.get('inquiry-' + a.id) || {}
      const date = dateOf(a.createdAt)
      const ignore =
        a.eventType === 'review_submission' ||
        row?.p.exclude ||
        testRecord([label, a.source, row?.c.email].join(' '))
      return { a, row, label, date, override, ignore }
    })
    .sort(
      (x, y) => (y.a.createdAt?.seconds || 0) - (x.a.createdAt?.seconds || 0),
    )
  const used = new Set()
  for (const entry of items) {
    const { a, row, label, date, override, ignore } = entry
    const exact = row?.visits.find(
      (v) => a.eventId && v.sourceEvent === a.eventId,
    )
    if (exact) {
      entry.visit = exact
      used.add(exact.id)
    }
    const key = norm(label).split(' ')[0]
    entry.conflict =
      !!row &&
      model.unlinked.some(
        (i) =>
          (key.length >= 3 &&
            norm(i.customerName || i.businessName).split(' ')[0] === key) ||
          (phone(row.c.phone) &&
            phone(row.c.phone) === phone(i.customerPhone)) ||
          (norm(row.c.email) && norm(row.c.email) === norm(i.customerEmail)),
      )
    entry.status = exact
      ? 'served'
      : override.outcome ||
        (ignore
          ? 'excluded'
          : !date || !row
            ? 'check'
            : a.status === 'scheduled' || row.p.booked
              ? 'booked'
              : entry.conflict || label === 'Unidentified'
                ? 'check'
                : 'unknown')
  }
  for (const e of items) {
    if (
      e.visit ||
      !e.row ||
      !e.date ||
      e.status === 'excluded' ||
      e.status === 'no'
    )
      continue
    const possible = e.row.visits
      .filter(
        (v) =>
          !v.sourceEvent &&
          !used.has(v.id) &&
          v.serviceDate >= e.date &&
          v.serviceDate <= plus(e.date, 30),
      )
      .sort((x, y) => x.serviceDate.localeCompare(y.serviceDate))
    if (possible.length) {
      e.visit = possible[0]
      used.add(e.visit.id)
      if (e.status !== 'served' && !e.override.outcome) e.status = 'linked'
    } else if (
      e.status === 'unknown' &&
      (e.row.receipts.length || e.row.visits.length)
    )
      e.status = 'check'
  }
  return { items, model, controls }
}
export const campaignId = (group) => 'program-' + group
export const lockId = (entry, kind) => 'inquirySend-' + entry.a.id + '-' + kind
const seconds = (t) => Number(t?.seconds || 0)
export function followups(data, day = today()) {
  const { items, model, controls } = history(data, day)
  const list = []
  for (const r of model.rows) {
    const { c, p, job } = r
    const mobile = phone(c.phone)
    const leads = items.filter((x) => x.row === r)
    const newest = leads[0]
    const blocked =
      permissionBlock(c, p, data.customers) ||
      controls.has('blocked-' + mobile) ||
      p.approval ||
      c.status === 'scheduled' ||
      c.status === 'booked'
    if (
      blocked ||
      leads.some(
        (e) =>
          e.status === 'booked' ||
          (e.status === 'check' && e.override.outcome === 'check'),
      )
    )
      continue
    const replies = [...controls.values()].filter(
      (v) => v.id.startsWith('reply-') && phone(v.from) === mobile,
    )
    const replied = (t) =>
      !seconds(t) || replies.some((v) => seconds(v.at) >= seconds(t))
    if (job) {
      if (
        r.block ||
        !r.active ||
        r.due !== day ||
        r.due <= job.serviceDate ||
        replied(job.createdAt) ||
        leads.some(
          (l) =>
            seconds(l.a.createdAt) > seconds(job.createdAt) &&
            l.status !== 'excluded',
        )
      )
        continue
      const kind = ['chef', 'restaurant', 'volume', 'catering'].includes(r.key)
        ? 'pro'
        : 'home'
      list.push({
        group: 'returns',
        kind,
        customerId: c.id,
        mobile,
        origin: job.serviceDate,
        key: 'send-' + job.id,
        service: job.id,
        due: r.due,
      })
      continue
    }
    if (
      !newest ||
      !newest.date ||
      newest.ignore ||
      !relevantInquiry(newest.a) ||
      newest.synthetic ||
      newest.conflict ||
      r.receipts.length ||
      c.lastServiceDate ||
      data.invoices.some((i) => i.customerId === c.id && valid(i)) ||
      !['no', 'unknown'].includes(newest.status) ||
      replied(newest.a.createdAt)
    )
      continue
    const { a, date, override } = newest
    if (
      a.synthetic ||
      ['closed', 'scheduled', 'lost', 'declined', 'booked'].includes(
        a.status,
      ) ||
      !['new', 'contacted'].includes(a.status) ||
      !a.customerId
    )
      continue
    if (leads.some((e) => ['booked', 'served', 'check'].includes(e.status)))
      continue
    const base = { customerId: c.id, mobile, origin: date, alertId: a.id }
    if (
      override.revisit === day &&
      newest.status === 'no' &&
      plus(date, 14) <= day &&
      !controls.has('reactivation-' + mobile)
    ) {
      list.push({
        ...base,
        group: 'reactivation',
        kind: 'older',
        key: 'reactivation-' + mobile,
        due: day,
      })
      continue
    }
    if (
      !['booking_request', 'form_submission'].includes(a.eventType) ||
      !a.popupVersion
    )
      continue
    for (const [index, delay] of [1, 4, 10].entries()) {
      const kind = groups.conversion[index],
        key = lockId(newest, kind)
      if (plus(date, delay) !== day || controls.has(key)) continue
      if (
        index &&
        controls.get(lockId(newest, groups.conversion[index - 1]))?.state !==
          'submitted'
      )
        continue
      if (
        [...controls.values()].some(
          (s) =>
            s.customerId === c.id &&
            s.id.startsWith('inquirySend-') &&
            s.alertId !== a.id &&
            dateOf(s.at) >= plus(day, -30),
        )
      )
        continue
      list.push({ ...base, group: 'conversion', kind, key, due: day })
    }
  }
  return list
}
export function authorizedBody(item, settings) {
  const cfg = settings.find((x) => x.id === campaignId(item.group))
  if (
    !groups[item.group]?.includes(item.kind) ||
    !cfg?.approvedBy ||
    !cfg.approvedAt?.seconds ||
    cfg.paused !== false ||
    !cfg.starts ||
    cfg.starts > item.due ||
    (item.group === 'conversion' && item.origin < cfg.starts)
  )
    return null
  const body = cfg.copy?.[item.kind]
  if (
    typeof body !== 'string' ||
    body.length > 480 ||
    !body.includes('Miami Knife Guy') ||
    !body.includes('Reply STOP to opt out.') ||
    body !== cfg.approvedCopy?.[item.kind]
  )
    return null
  return { body, by: cfg.approvedBy }
}
