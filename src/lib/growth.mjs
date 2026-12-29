export const segments = {
  home: ['Home cook', 120],
  avid: ['Frequent home cook', 90],
  occasional: ['Occasional cook', 180],
  chef: ['Professional chef', 35],
  restaurant: ['Restaurant', 28],
  volume: ['High-volume kitchen', 18],
  catering: ['Catering', 49],
}
export const today = (date = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' }).format(
    date,
  )
export function plus(day, n) {
  const d = new Date(day + 'T12:00:00Z')
  if (!Number.isFinite(+d)) return ''
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
export const phone = (v) =>
  String(v || '')
    .replace(/\D/g, '')
    .replace(/^1(?=\d{10}$)/, '')
export const norm = (v) =>
  String(v || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
export const name = (c) =>
  c.businessName ||
  c.restaurantName ||
  c.contactName ||
  [c.firstName, c.lastName].filter(Boolean).join(' ') ||
  ''
export const complete = (s) =>
  ['complete', 'paid'].includes(s.status) && s.paymentStatus !== 'refunded'
export const valid = (i) =>
  !['draft', 'void', 'refunded'].includes(i.status) &&
  i.paymentStatus !== 'refunded'
export const paid = (i) =>
  valid(i) && (i.paymentStatus === 'paid' || i.status === 'paid')
export const collected = (i) =>
  !valid(i) ? 0 : paid(i) ? Number(i.total || 0) : Number(i.amountPaid || 0)
export const balance = (i) =>
  !valid(i) || paid(i)
    ? 0
    : Math.max(0, Number(i.balanceDue ?? Number(i.total || 0) - collected(i)))
export const segment = (c, p = {}) =>
  Object.hasOwn(segments, p.segment)
    ? p.segment
    : c.businessName || c.restaurantName || c.serviceType === 'restaurant'
      ? 'restaurant'
      : 'home'
export function schedule(day, key, history = [], override = '') {
  const dates = [
    ...new Set([
      day,
      ...history
        .filter((s) => complete(s) && s.serviceDate < day)
        .map((s) => s.serviceDate),
    ]),
  ]
    .sort()
    .slice(-5)
  const gaps = dates
    .slice(1)
    .map((d, i) => (Date.parse(d) - Date.parse(dates[i])) / 86400000)
    .filter((n) => n >= 14 && n <= 365)
    .sort((a, b) => a - b)
  const learned =
    gaps.length >= 2
      ? Math.round(
          (0.9 *
            (gaps[Math.floor((gaps.length - 1) / 2)] +
              gaps[Math.floor(gaps.length / 2)])) /
            2,
        )
      : 0
  const days = Number(override) || learned || segments[key]?.[1] || 120
  return {
    due: plus(day, days),
    days,
    reason: override
      ? 'Custom interval'
      : learned
        ? 'Based on past visits'
        : segments[key]?.[0] || 'Home cook',
  }
}
export function matchContact(i, customers) {
  const matches = customers.filter(
    (c) =>
      (phone(i.customerPhone).length === 10 &&
        phone(c.phone) === phone(i.customerPhone)) ||
      (norm(i.customerEmail) && norm(c.email) === norm(i.customerEmail)),
  )
  if (matches.length !== 1) return null
  const c = matches[0]
  if (i.customerEmail && c.email && norm(i.customerEmail) !== norm(c.email))
    return null
  if (i.customerPhone && c.phone && phone(i.customerPhone) !== phone(c.phone))
    return null
  if (
    i.businessName &&
    c.businessName &&
    norm(i.businessName) !== norm(c.businessName)
  )
    return null
  return c
}
export function permissionBlock(c, p, all) {
  const number = phone(c.phone)
  if (
    !name(c) ||
    /\b(test|demo|unnamed|sample|coondog)\b/i.test(name(c)) ||
    p.exclude
  )
    return 'Check contact'
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(number)) return 'Check mobile'
  if (all.filter((x) => phone(x.phone) === number).length !== 1)
    return 'Shared or duplicate number'
  if (p.stop || c.doNotText || c.optIn === false || c.smsOptOut)
    return 'Do not text'
  if (
    !p.consentAt ||
    !p.evidence?.trim() ||
    p.mobile !== number ||
    !p.marketing
  )
    return 'No documented marketing permission'
  if(p.recurring||p.member||p.booked||p.paused)return 'Managed, booked or paused'
  return ''
}
export function outreachBlock(c,p,all,job,invoice){
  const hold=permissionBlock(c,p,all)
  if(hold)return hold
  if (
    !job?.growthVersion ||
    job.historical ||
    !complete(job) ||
    !invoice ||
    Number(invoice.total) <= 0 ||
    invoice.customerId !== c.id ||
    !paid(invoice)
  )
    return 'No eligible paid closeout'
  if (p.recurring || invoice.recurring || p.member || job.member)
    return 'Managed schedule'
  if (p.booked || p.paused) return 'Booked or paused'
  return ''
}
export function analyze(
  {
    customers = [],
    services = [],
    invoices = [],
    commercial = [],
    leadAlerts = [],
    settings = [],
  },
  day = today(),
) {
  const prefs = new Map(
    settings
      .filter((p) => p.id.startsWith('growth-'))
      .map((p) => [p.id.slice(7), p]),
  )
  const jobs = services
    .filter(complete)
    .sort(
      (a, b) =>
        String(b.serviceDate).localeCompare(String(a.serviceDate)) ||
        (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0),
    )
  const bills = invoices.filter(valid)
  const rows = customers.map((c) => {
    const p = prefs.get(c.id) || {}
    const visits = jobs.filter((s) => s.customerId === c.id),
      job = visits[0]
    const receipts = bills.filter((i) => i.customerId === c.id)
    const invoice =
      job &&
      receipts.find(
        (i) => i.id === job.invoiceId || i.serviceRecordId === job.id,
      )
    const key = segment(c, { segment: p.segment || job?.segment })
    const plan = schedule(job?.serviceDate, key, visits, p.interval)
    const task = p.task?.service === job?.id ? p.task : null
    const due =
      task?.until ||
      ((!job || c.lastServiceDate === job.serviceDate) && c.nextFollowUpDate) ||
      job?.nextFollowUpDate ||
      plan.due
    const block = settings.some((x) => x.id === 'blocked-' + phone(c.phone))
      ? 'Do not text'
      : settings.some((x) => x.id === 'send-' + job?.id)
        ? 'Check Activity for prior submission'
        : outreachBlock(c, p, customers, job, invoice)
    const amount = receipts.reduce((s, i) => s + collected(i), 0)
    const active =
      !!due &&
      (!invoice || valid(invoice)) &&
      !task?.done &&
      !p.paused &&
      !p.booked &&
      !p.exclude
    return {
      c,
      p,
      key,
      visits,
      job,
      invoice,
      receipts,
      amount,
      due,
      active,
      block,
      plan,
      estimate: receipts.filter(paid).length
        ? receipts.filter(paid).reduce((s, i) => s + collected(i), 0) /
          receipts.filter(paid).length
        : 0,
    }
  })
  const queue = rows
    .filter((r) => r.active)
    .sort((a, b) => a.due.localeCompare(b.due) || b.estimate - a.estimate)
  const leads = leadAlerts.filter(
    (l) =>
      l.status === 'new' &&
      !jobs.some(
        (s) =>
          s.customerId === l.customerId &&
          !s.historical &&
          s.createdAt?.seconds >= l.createdAt?.seconds,
      ),
  )
  const unlinked = bills.filter(
    (i) => !customers.some((c) => c.id === i.customerId),
  )
  const businesses = new Map()
  for (const i of bills) {
    if (
      i.invoiceType !== 'b2b' ||
      !i.businessName ||
      !i.customerId ||
      commercial.some(
        (a) =>
          a.customerId === i.customerId ||
          norm(a.businessName) === norm(i.businessName),
      )
    )
      continue
    const c = customers.find((c) => c.id === i.customerId)
    if (c && (!c.businessName || norm(c.businessName) === norm(i.businessName)))
      businesses.set(norm(i.businessName), {
        ...c,
        businessName: i.businessName,
      })
  }
  const conflicts = rows.filter(
    ({ c, p }) =>
      !p.exclude &&
      (!name(c) ||
        /\b(test|demo|unnamed|sample|coondog)\b/i.test(name(c)) ||
        customers.some(
          (x) =>
            x.id !== c.id &&
            ((phone(c.phone).length === 10 &&
              phone(x.phone) === phone(c.phone)) ||
              (norm(c.email) && norm(c.email) === norm(x.email))),
        )),
  )
  return {
    rows,
    queue,
    due: queue.filter((r) => r.due <= day),
    leads,
    unlinked,
    businesses: [...businesses.values()],
    conflicts,
    bills,
    jobs,
  }
}
export function message(kind, brand) {
  const body = {
    club: 'Would you like details about Miami Knife Club for ongoing sharpening?',
    overnight:
      'Interested in Sharp After Dark? We can arrange overnight pickup and return for your kitchen.',
    return:
      'How are your knives cutting? If they’re ready for a touch-up, reply here to arrange your next sharpening.',
  }
  return (
    'Hi, it’s ' +
    brand.ownerName +
    ' from ' +
    brand.businessName +
    '. ' +
    body[kind] +
    ' Reply STOP to opt out.'
  )
}
export function account(c, stamp) {
  return {
    customerId: c.id,
    businessName: c.businessName,
    contactName: c.contactName || '',
    phone: c.phone || '',
    email: c.email || '',
    address: c.address || '',
    accountType: 'other',
    accountStatus: 'active',
    trustStage: 'closed',
    source: 'completed_service',
    createdAt: stamp,
  }
}
