import { auth } from './firebase'
export async function serviceCall(body, customer) {
  const res = await fetch(
    '/api/services' +
      (customer ? '?customer=' + encodeURIComponent(customer) : ''),
    {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + (await auth.currentUser.getIdToken()),
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    },
  )
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Service history unavailable.')
  if (body) window.dispatchEvent(new Event('service-saved'))
  return data
}
export function watchServices(done, fail, customer) {
  let active = true,
    version = 0
  function load() {
    const v = ++version
    serviceCall(null, customer)
      .then((data) => {
        if (active && version === v) done(data.services)
      })
      .catch((e) => {
        if (active && version === v) fail(e)
      })
  }
  load()
  window.addEventListener('service-saved', load)
  window.addEventListener('focus', load)
  return () => {
    active = false
    window.removeEventListener('service-saved', load)
    window.removeEventListener('focus', load)
  }
}
