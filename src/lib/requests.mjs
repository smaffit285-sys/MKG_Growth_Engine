export function inventory(details = {}) {
  const reply = String(details.assistantReply || '')
  const rows = [
    ...reply.matchAll(
      /^(\d+)\. ([^\n]+)\nWhat I can see: ([^\n]+)\nLikely service: ([^\n]+)\nBlade length: ([^\n]+)/gm,
    ),
  ]
  if (rows.some((m, i) => Number(m[1]) !== i + 1)) return []
  return rows.map((m) => ({
    label: m[2].trim().slice(0, 160),
    specs: m[5].trim().slice(0, 120),
    observation: m[3].slice(0, 500),
    suggestion: m[4].slice(0, 300),
  }))
}
export function requestLink(item) {
  return (
    '/customer/' +
    encodeURIComponent(item.customerId) +
    '?request=' +
    encodeURIComponent(item.eventId || 'latest')
  )
}
