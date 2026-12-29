self.addEventListener('push', (event) => {
  const { customerId, eventId, count } = event.data.json()
  const path =
    '/customer/' +
    encodeURIComponent(customerId) +
    '?request=' +
    encodeURIComponent(eventId)
  event.waitUntil(
    self.registration.showNotification('Growth Engine · New request', {
      body:
        'Update the CRM. Inquiry saved' +
        (count ? ' with ' + count + ' photo' + (count === 1 ? '' : 's') : '') +
        '.',
      icon: '/growth-engine-icon-192.png',
      tag: 'request-' + eventId,
      data: { path },
    }),
  )
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(self.clients.openWindow(event.notification.data.path))
})
