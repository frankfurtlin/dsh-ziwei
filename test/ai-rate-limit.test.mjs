import test from 'node:test'
import assert from 'node:assert/strict'
import { createRateLimiter, handleAiRequest, resetAiRateLimit } from '../lib/ai.js'
import { makeRequest, makeResponse } from './fake-http.mjs'

const BODY = JSON.stringify({ topic: 'overview', digest: '【基本信息】测试盘面' })

function configureRateLimit(limit, windowMs = 60_000) {
  process.env.DSH_ZIWEI_AI_RATE_LIMIT = String(limit)
  process.env.DSH_ZIWEI_AI_RATE_WINDOW_MS = String(windowMs)
  resetAiRateLimit()
}

function makeAiContext(calls) {
  return {
    get(name) {
      if (name === 'llm') {
        return {
          async *stream() {
            calls.count += 1
            yield { type: 'text-delta', text: '结论' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      }
      if (name === 'agentDefaultModel') {
        return { currentSelection: () => ({ provider: 'test-provider', model: 'test-model' }) }
      }
      return undefined
    },
  }
}

async function callAi(calls, remoteAddress, headers = {}) {
  const ctx = makeAiContext(calls)
  const req = makeRequest({
    url: '/ziwei/ai',
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: BODY,
    remoteAddress,
  })
  const { res, state } = makeResponse()
  await handleAiRequest(ctx, req, res)
  return state
}

function normalizedHeaders(state) {
  return Object.fromEntries(Object.entries(state.headers || {}).map(([key, value]) => [key.toLowerCase(), value]))
}

function assertSecurityHeaders(state, label) {
  const headers = normalizedHeaders(state)
  assert.equal(headers['x-content-type-options'], 'nosniff', label)
  assert.equal(headers['referrer-policy'], 'no-referrer', label)
  assert.match(String(headers['permissions-policy']), /camera=\(\)/, label)
  assert.equal(headers['x-frame-options'], 'SAMEORIGIN', label)
  assert.match(String(headers['content-security-policy']), /frame-ancestors 'self'/, label)
}

test.after(() => {
  delete process.env.DSH_ZIWEI_AI_RATE_LIMIT
  delete process.env.DSH_ZIWEI_AI_RATE_WINDOW_MS
  resetAiRateLimit()
})

test('createRateLimiter enforces a fixed window and resets with time', () => {
  let now = 1_000
  const limiter = createRateLimiter({ limit: 2, windowMs: 1_000, now: () => now })
  assert.equal(limiter.check('a').allowed, true)
  assert.equal(limiter.check('a').allowed, true)
  const blocked = limiter.check('a')
  assert.equal(blocked.allowed, false)
  assert.equal(blocked.retryAfterSeconds, 1)
  assert.equal(limiter.check('b').allowed, true)
  now = 2_000
  assert.equal(limiter.check('a').allowed, true)
})

test('createRateLimiter caps the number of tracked keys', () => {
  const limiter = createRateLimiter({ limit: 1, windowMs: 1_000, maxKeys: 2, now: () => 0 })
  limiter.check('a')
  limiter.check('b')
  limiter.check('c')
  assert.equal(limiter.size(), 2)
})

test('limit 0 disables rate limiting', () => {
  const limiter = createRateLimiter({ limit: 0, windowMs: 1_000, now: () => 0 })
  for (let i = 0; i < 5; i += 1) assert.equal(limiter.check('a').allowed, true)
  assert.equal(limiter.size(), 0)
})

test('handleAiRequest returns 429 after the per-address quota without calling the model again', async () => {
  configureRateLimit(1)
  const calls = { count: 0 }

  const first = await callAi(calls, '203.0.113.10')
  assert.equal(first.status, 200)
  assert.match(first.body, /"type":"delta"/)
  assert.equal(calls.count, 1)
  assertSecurityHeaders(first, 'SSE response')

  const second = await callAi(calls, '203.0.113.10')
  assert.equal(second.status, 429)
  assert.equal(calls.count, 1, 'model must not be called when the limiter rejects')
  assert.match(second.body, /过于频繁/)
  assert.match(second.headers['retry-after'], /^\d+$/)
  assert.ok(Number(second.headers['retry-after']) >= 1)
  assertSecurityHeaders(second, '429 response')

  const otherClient = await callAi(calls, '203.0.113.11')
  assert.equal(otherClient.status, 200)
  assert.equal(calls.count, 2)
})

test('rate limit key is the connection address, not a spoofable x-forwarded-for header', async () => {
  configureRateLimit(1)
  const calls = { count: 0 }
  const first = await callAi(calls, '203.0.113.20', { 'x-forwarded-for': '198.51.100.1' })
  assert.equal(first.status, 200)
  const second = await callAi(calls, '203.0.113.20', { 'x-forwarded-for': '198.51.100.2' })
  assert.equal(second.status, 429)
})

test('DSH_ZIWEI_AI_RATE_LIMIT=0 disables the limiter', async () => {
  configureRateLimit(0)
  const calls = { count: 0 }
  assert.equal((await callAi(calls, '203.0.113.30')).status, 200)
  assert.equal((await callAi(calls, '203.0.113.30')).status, 200)
})
