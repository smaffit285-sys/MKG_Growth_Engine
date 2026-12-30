import test from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { directoryHandler } from '../api/partnerships.js'
import { changes, currentDay, due, share } from '../src/lib/partnerships.mjs'
test('Only signed-in owners and admins can retrieve the commercial directory', async () => {
  const seed = [{ key: 'sample' }]
  const data = gzipSync(JSON.stringify(seed)).toString('base64')
  for (const [role, code] of [
    ['', 401],
    ['bad', 401],
    ['readonly', 403],
    ['staff', 403],
    ['marketing', 403],
    ['admin', 200],
    ['owner', 200],
  ]) {
    const handler = directoryHandler(
      async () => ({
        collection: () => ({
          doc: () => ({ get: async () => ({ data: () => ({ role }) }) }),
        }),
      }),
      async (t) => {
        if (t === 'bad') throw Error()
        return { uid: 'test' }
      },
      () => data,
    )
    const res = {
      setHeader() {},
      status(n) {
        this.code = n
        return this
      },
      json(d) {
        this.body = d
      },
      end() {},
    }
    await handler(
      { method: 'GET', headers: { authorization: 'Bearer ' + role } },
      res,
    )
    assert.equal(res.code, code)
    assert.deepEqual(res.body, code === 200 ? seed : undefined)
  }
})
test('A suppressed lead is not due and keeps its outreach history', () => {
  const x = {
    n: 'Demo',
    key: 'test',
    activity: [{ entry: 'first' }],
    stage: 'Interested',
    revision: 2,
  }
  const a = changes(
    x,
    { stage: 'Do not contact', next: '2026-01-01' },
    'requested',
    'now',
  )
  assert.equal(a.partnership.next, '')
  assert.equal(a.accountStatus, 'lost')
  assert.equal(a.partnership.activity.length, 2)
  assert.equal(a.partnership.revision, 3)
  assert.equal(
    due({ ...a.partnership, next: '2026-01-01' }, '2026-01-01'),
    false,
  )
  assert.equal(due({ stage: 'New', next: '2026-01-01' }, '2026-01-01'), true)
  assert.equal(currentDay(new Date('2026-12-30T02:00Z')), '2026-12-29')
  assert.equal(share({}), null)
  assert.equal(share({ h: 2, total: 4 }), 0.5)
})
