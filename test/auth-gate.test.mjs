import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, rejectUnprivileged } from '../lib/index.js'

function makeResponse() {
  const state = {
    status: null,
    headers: null,
    body: '',
    headersSent: false,
    ended: false,
  }
  const res = {
    get headersSent() {
      return state.headersSent
    },
    writeHead(status, headers) {
      state.status = status
      state.headers = headers
      state.headersSent = true
    },
    end(chunk) {
      if (chunk !== undefined && chunk !== null) state.body += String(chunk)
      state.ended = true
    },
  }
  return { res, state }
}

function makeContext({ connection, auth } = {}) {
  const ctx = {
    connection,
    auth,
    reads: [],
    get(name, required) {
      ctx.reads.push({ name, required })
      if (name === 'connection') return ctx.connection
      if (name === 'connection:authentication') return ctx.auth
      return undefined
    },
  }
  return ctx
}

function run(ctx, req = { url: '/ziwei/chart', method: 'GET', headers: {} }) {
  const { res, state } = makeResponse()
  const blocked = rejectUnprivileged(ctx, req, res)
  return { blocked, res, state }
}

for (const status of [401, 403]) {
  test(`0.3: requestRejection ${status} is rejected`, () => {
    const req = { url: '/ziwei/chart' }
    const ctx = makeContext({
      connection: {
        requestRejection(request) {
          assert.equal(request, req)
          return status
        },
      },
    })
    const result = run(ctx, req)
    assert.equal(result.blocked, true)
    assert.equal(result.state.status, status)
    assert.equal(result.state.ended, true)
  })
}

test('0.3: requestRejection undefined allows the request', () => {
  const ctx = makeContext({ connection: { requestRejection: () => undefined } })
  const result = run(ctx)
  assert.equal(result.blocked, false)
  assert.equal(result.state.status, null)
  assert.equal(result.state.headersSent, false)
  assert.equal(result.state.ended, false)
})

test('0.3: throwing requestRejection fails closed with 401', () => {
  const ctx = makeContext({
    connection: {
      requestRejection() {
        throw new Error('old gate failed')
      },
    },
  })
  const result = run(ctx)
  assert.equal(result.blocked, true)
  assert.equal(result.state.status, 401)
})

test('0.3: requestRejection wins over the 0.4 interface when both exist', () => {
  let trustedCalls = 0
  const ctx = makeContext({
    connection: {
      requestRejection: () => 403,
      isTrustedRequest() {
        trustedCalls += 1
        return true
      },
    },
    auth: { authenticate: () => ({ peer: { id: 'p' } }) },
  })
  const result = run(ctx)
  assert.equal(result.blocked, true)
  assert.equal(result.state.status, 403)
  assert.equal(trustedCalls, 0)
})

test('0.4: trusted request with a peer is allowed', () => {
  const req = { url: '/ziwei/chart' }
  const seen = []
  const ctx = makeContext({
    connection: {
      isTrustedRequest(request) {
        seen.push(request)
        return true
      },
      admit() {
        throw new Error('admit must not be used as the version marker')
      },
    },
    auth: {
      authenticate(request) {
        seen.push(request)
        return { peer: { id: 'p' } }
      },
    },
  })
  const result = run(ctx, req)
  assert.equal(result.blocked, false)
  assert.equal(result.state.status, null)
  assert.deepEqual(seen, [req, req])
  assert.equal(ctx.reads.find((read) => read.name === 'connection:authentication')?.required, false)
})

test('0.4: untrusted request is 403 and never authenticates', () => {
  let authenticateCalls = 0
  const ctx = makeContext({
    connection: { isTrustedRequest: () => false },
    auth: {
      authenticate() {
        authenticateCalls += 1
        return { peer: { id: 'p' } }
      },
    },
  })
  const result = run(ctx)
  assert.equal(result.blocked, true)
  assert.equal(result.state.status, 403)
  assert.equal(authenticateCalls, 0)
})

test('0.4: isTrustedRequest must be strictly true', () => {
  for (const value of ['true', 1, {}, [], undefined, null]) {
    const ctx = makeContext({
      connection: { isTrustedRequest: () => value },
      auth: { authenticate: () => ({ peer: { id: 'p' } }) },
    })
    const result = run(ctx)
    assert.equal(result.blocked, true, `isTrustedRequest()=${String(value)} must be rejected`)
    assert.equal(result.state.status, 403)
  }
})

test('0.4: a connection with only admit() is rejected with 401', () => {
  const ctx = makeContext({
    connection: { admit: () => ({ peer: { id: 'p' } }) },
    auth: { authenticate: () => ({ peer: { id: 'p' } }) },
  })
  const result = run(ctx)
  assert.equal(result.blocked, true)
  assert.equal(result.state.status, 401)
})

test('0.4: missing or throwing connection is rejected with 401', () => {
  for (const connection of [undefined, null, {}]) {
    const ctx = makeContext({ connection })
    const result = run(ctx)
    assert.equal(result.blocked, true)
    assert.equal(result.state.status, 401)
  }
  const throwing = {
    get() {
      throw new Error('connection unavailable')
    },
  }
  const result = run(throwing)
  assert.equal(result.blocked, true)
  assert.equal(result.state.status, 401)
})

test('0.4: missing authentication service or authenticate() is rejected with 401', () => {
  for (const auth of [undefined, null, {}, { authenticate: null }, { authenticate: 'authenticate' }]) {
    const ctx = makeContext({
      connection: { isTrustedRequest: () => true },
      auth,
    })
    const result = run(ctx)
    assert.equal(result.blocked, true)
    assert.equal(result.state.status, 401)
  }
})

test('0.4: throwing isTrustedRequest or authenticate fails closed with 401', () => {
  const trustThrows = makeContext({
    connection: {
      isTrustedRequest() {
        throw new Error('trust check failed')
      },
    },
  })
  assert.equal(run(trustThrows).state.status, 401)

  const authThrows = makeContext({
    connection: { isTrustedRequest: () => true },
    auth: {
      authenticate() {
        throw new Error('authentication failed')
      },
    },
  })
  assert.equal(run(authThrows).state.status, 401)
})

test('0.4: numeric rejection statuses are forwarded', () => {
  for (const status of [401, 403, 503]) {
    const ctx = makeContext({
      connection: { isTrustedRequest: () => true },
      auth: { authenticate: () => ({ rejection: status }) },
    })
    const result = run(ctx)
    assert.equal(result.blocked, true)
    assert.equal(result.state.status, status)
  }
})

test('0.4: numeric rejection wins over an accompanying peer', () => {
  const ctx = makeContext({
    connection: { isTrustedRequest: () => true },
    auth: { authenticate: () => ({ rejection: 401, peer: { id: 'p' } }) },
  })
  const result = run(ctx)
  assert.equal(result.blocked, true)
  assert.equal(result.state.status, 401)
})

test('0.4: malformed admission results are rejected with 401', () => {
  const malformed = [
    undefined,
    null,
    {},
    Promise.resolve({ peer: { id: 'p' } }),
    'peer',
    42,
    () => ({ peer: { id: 'p' } }),
    [],
    { rejection: '401' },
    { rejection: undefined },
    { rejection: NaN },
    { rejection: 0 },
    { rejection: 200 },
    { rejection: 401.5 },
  ]
  for (const admission of malformed) {
    const ctx = makeContext({
      connection: { isTrustedRequest: () => true },
      auth: { authenticate: () => admission },
    })
    const result = run(ctx)
    assert.equal(result.blocked, true, `admission=${String(admission)} must be rejected`)
    assert.equal(result.state.status, 401)
  }
})

test('0.4: an object containing peer is allowed', () => {
  for (const peer of [{ id: 'p' }, undefined, null]) {
    const ctx = makeContext({
      connection: { isTrustedRequest: () => true },
      auth: { authenticate: () => ({ peer }) },
    })
    const result = run(ctx)
    assert.equal(result.blocked, false)
    assert.equal(result.state.status, null)
  }
})

test('gate reads services per request instead of caching them', () => {
  const ctx = makeContext({
    connection: { isTrustedRequest: () => true },
    auth: { authenticate: () => ({ peer: { id: 'p' } }) },
  })
  assert.equal(run(ctx).blocked, false)

  ctx.auth = undefined
  const noAuth = run(ctx)
  assert.equal(noAuth.blocked, true)
  assert.equal(noAuth.state.status, 401)

  ctx.connection = { requestRejection: () => 403 }
  const oldGate = run(ctx)
  assert.equal(oldGate.blocked, true)
  assert.equal(oldGate.state.status, 403)

  const authReads = ctx.reads.filter((read) => read.name === 'connection:authentication')
  assert.equal(authReads.length, 2)
})

test('apply registers /ziwei behind the gate and rejects before proxying', () => {
  const routes = []
  const ctx = makeContext({ connection: { requestRejection: () => 403 } })
  ctx.effect = (fn) => fn()
  ctx.webServer = {
    register(route) {
      routes.push(route)
      return () => {}
    },
  }
  apply(ctx)
  assert.equal(routes.length, 1)
  assert.equal(routes[0].path, '/ziwei')
  const { res, state } = makeResponse()
  routes[0].handler({ url: '/ziwei/chart', method: 'GET', headers: {} }, res)
  assert.equal(state.status, 403)
  assert.equal(state.ended, true)
})
