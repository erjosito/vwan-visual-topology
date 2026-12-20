export async function collectLearningMetrics({ url, key, fetchImpl = fetch, now = new Date() }) {
  if (!/^https:\/\/[a-z0-9-]+\.azurewebsites\.net\/api\/internal\/learning-statistics$/i.test(url ?? '') || !key) {
    throw new Error('Configure the learning statistics endpoint and its function key.')
  }

  const response = await fetchImpl(url, {
    headers: { 'x-functions-key': key, Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
  })
  if (!response.ok) throw new Error(`Learning statistics: HTTP ${response.status}.`)
  const result = await response.json()
  if (result?.version !== 1 || ![result.participants, result.completedChallenge, result.blackBelt]
    .every((value) => Number.isSafeInteger(value) && value >= 0)
    || result.participants > 10000 || result.completedChallenge > result.participants
    || result.blackBelt > result.participants) throw new Error('Invalid learning statistics response.')
  return {
    status: 'available', collectedAt: now.toISOString(), participants: result.participants,
    completedChallenge: result.completedChallenge, blackBelt: result.blackBelt,
  }
}

export async function collectOptionalLearningMetrics(options, logError) {
  try {
    return await collectLearningMetrics(options)
  } catch {
    logError('Learning statistics collection failed; check endpoint configuration and user-cloud health.')
    return { status: 'unavailable' }
  }
}
