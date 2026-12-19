import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collectLearningMetrics, collectOptionalLearningMetrics } from '../functions/github-statistics/learning.mjs'

const url = 'https://cloud.azurewebsites.net/api/internal/learning-statistics'

test('collects only aggregate counts through the scoped function key', async () => {
  const result = await collectLearningMetrics({
    url, key: 'secret', now: new Date('2026-12-19T04:17:00Z'),
    fetchImpl: async (target, options) => {
      assert.equal(target, url)
      assert.equal(options.headers['x-functions-key'], 'secret')
      assert.equal(options.redirect, 'error')
      return Response.json({ version: 1, participants: 5, completedChallenge: 4, blackBelt: 2, owner: 'not retained' })
    },
  })

  assert.deepEqual(result, { status: 'available', collectedAt: '2026-12-19T04:17:00.000Z',
    participants: 5, completedChallenge: 4, blackBelt: 2 })
})

test('isolates and reports optional learning failures without leaking secrets', async () => {
  const logs = []
  assert.deepEqual(await collectOptionalLearningMetrics({ url, key: 'secret',
    fetchImpl: async () => { throw new Error('secret must not leak') } }, message => logs.push(message)),
  { status: 'unavailable' })
  assert.match(logs[0], /collection failed/)
  assert.doesNotMatch(logs[0], /secret/)
})

test('rejects invalid endpoints, errors and inconsistent or malformed counts', async () => {
  await assert.rejects(collectLearningMetrics({ url: 'https://example.com/', key: 'secret' }), /endpoint/)
  await assert.rejects(collectLearningMetrics({ url, key: 'secret',
    fetchImpl: async () => new Response('', { status: 403 }) }), /HTTP 403/)
  for (const data of [
    { version: 1, participants: 2, completedChallenge: 3, blackBelt: 0 },
    { version: 1, participants: 2, completedChallenge: 0, blackBelt: -1 },
    { version: 1, participants: null, completedChallenge: 0, blackBelt: 0 },
  ]) await assert.rejects(collectLearningMetrics({ url, key: 'secret', fetchImpl: async () => Response.json(data) }), /Invalid/)
})
