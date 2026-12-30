export const stages = [
  'New',
  'Contacted',
  'Interested',
  'Board review',
  'Pilot booked',
  'Active',
  'Later',
  'Declined',
  'Do not contact',
]
export const inactive = (s) => ['Do not contact', 'Declined'].includes(s)
export function currentDay(d = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/New_York',
  }).format(d)
}
export function due(x, day = currentDay()) {
  return Boolean(!inactive(x.stage) && x.next && x.next <= day)
}
export const share = (x) => (x.total ? x.h / x.total : null)
export function distance(a, b) {
  return Math.hypot((a.loc[0] - b.loc[0]) * 69, (a.loc[1] - b.loc[1]) * 62.2)
}
export function changes(x, form, entry, now) {
  const stage = form.stage
  if (!stages.includes(stage)) throw Error('Choose a valid stage.')
  const contactName = form.person?.trim() || '',
    phone = form.phone?.trim() || '',
    email = form.email?.trim() || ''
  const notes = form.notes?.trim() || ''
  const activity = [...(x.activity || [])]
  if (entry.trim() || stage !== x.stage)
    activity.unshift({ at: now, stage, entry: entry.trim() || 'Stage updated' })
  const details = {
    ...form,
    stage,
    activity,
    next: inactive(stage) ? '' : form.next || '',
    revision: (x.revision || 0) + 1,
  }
  return {
    businessName: x.n,
    accountType: 'condominium',
    partnershipKey: x.key,
    address: [x.ad, x.city, 'FL ' + x.zip].join(', '),
    phone,
    email,
    contactName,
    notes,
    source: 'Partnership map',
    partnership: details,
    accountStatus:
      {
        Active: 'active',
        'Pilot booked': 'trial',
        Later: 'paused',
        Declined: 'lost',
        'Do not contact': 'lost',
      }[stage] || 'prospect',
    trustStage:
      { New: 'cold', 'Board review': 'proposal_sent', Active: 'closed' }[
        stage
      ] || 'introduced',
  }
}
