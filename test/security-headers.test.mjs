import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SECURITY_HEADERS, withSecurityHeaders } from '../lib/security-headers.js'
import { makeRequest, makeResponse } from './fake-http.mjs'

const upstream = http.createServer((req, res) => {
  res.writeHead(200, {
    'content-type': 'text/plain; charset=utf-8',
    'x-frame-options': 'DENY',
  })
  res.end(`upstream:${req.url}`)
})
await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve))
process.env.DSH_ZIWEI_UPSTREAM_PORT = String(upstream.address().port)
const { apply } = await import('../lib/index.js')

test.after(async () => {
  upstream.closeAllConnections?.()
  await new Promise((resolve) => upstream.close(resolve))
})

function makeHandler({ reject = false } = {}) {
  const routes = []
  const ctx = {
    get(name) {
      if (name === 'connection') {
        return reject ? { requestRejection: () => 401 } : { requestRejection: () => undefined }
      }
      return undefined
    },
    effect(fn) {
      fn()
    },
    webServer: {
      register(route) {
        routes.push(route)
        return () => {}
      },
    },
  }
  apply(ctx)
  return routes[0].handler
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
  assert.doesNotMatch(String(headers['content-security-policy']), /frame-ancestors 'none'/, label)
}

test('security headers allow same-origin iframe embedding', () => {
  assert.equal(SECURITY_HEADERS['x-content-type-options'], 'nosniff')
  assert.equal(SECURITY_HEADERS['referrer-policy'], 'no-referrer')
  assert.match(SECURITY_HEADERS['permissions-policy'], /camera=\(\)/)
  assert.match(SECURITY_HEADERS['content-security-policy'], /frame-ancestors 'self'/)
  assert.doesNotMatch(SECURITY_HEADERS['content-security-policy'], /frame-ancestors 'none'/)
  assert.notEqual(SECURITY_HEADERS['x-frame-options'], 'DENY')
})

test('withSecurityHeaders overrides an upstream frame policy', () => {
  const merged = withSecurityHeaders({ 'x-frame-options': 'DENY', 'cache-control': 'no-store' })
  assert.equal(merged['x-frame-options'], 'SAMEORIGIN')
  assert.equal(merged['cache-control'], 'no-store')
})

test('rejected requests still carry security headers', () => {
  const handler = makeHandler({ reject: true })
  const { res, state } = makeResponse()
  handler(makeRequest({ url: '/ziwei/chart', method: 'GET' }), res)
  assert.equal(state.status, 401)
  assertSecurityHeaders(state, '401 response')
})

test('proxied app responses carry security headers', async () => {
  const handler = makeHandler()
  const { res, state, done } = makeResponse()
  handler(makeRequest({ url: '/ziwei/chart?x=1', method: 'GET' }), res)
  await done
  assert.equal(state.status, 200)
  assert.equal(state.body, 'upstream:/ziwei/chart?x=1')
  assertSecurityHeaders(state, 'proxied page')
  assert.equal(normalizedHeaders(state)['x-frame-options'], 'SAMEORIGIN')
})

test('birth API responses carry security headers', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-ziwei-headers-'))
  const previous = process.env.DSH_ZIWEI_BIRTH_FILE
  process.env.DSH_ZIWEI_BIRTH_FILE = join(dir, 'birth.json')
  try {
    const handler = makeHandler()
    const { res, state, done } = makeResponse()
    handler(makeRequest({ url: '/ziwei/birth', method: 'GET' }), res)
    await done
    assert.equal(state.status, 200)
    assert.equal(JSON.parse(state.body).ok, true)
    assertSecurityHeaders(state, 'birth GET')
  } finally {
    if (previous === undefined) delete process.env.DSH_ZIWEI_BIRTH_FILE
    else process.env.DSH_ZIWEI_BIRTH_FILE = previous
    await rm(dir, { recursive: true, force: true })
  }
})

test('405 responses carry security headers', () => {
  const handler = makeHandler()
  const { res, state } = makeResponse()
  handler(makeRequest({ url: '/ziwei/birth/some-id', method: 'GET' }), res)
  assert.equal(state.status, 405)
  assert.equal(state.headers.allow, 'PATCH, DELETE')
  assertSecurityHeaders(state, '405 response')
})
