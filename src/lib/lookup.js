export async function lookup(data) {
  const response = await fetch('/api/registration', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!response.ok) throw new Error('Registration lookup unavailable')
  return response.json()
}
