import { Readable } from 'node:stream'

/** Minimal fake node:http response that records status/headers/body and resolves on end(). */
export function makeResponse() {
  const state = {
    status: null,
    headers: null,
    body: '',
    headersSent: false,
    writableEnded: false,
  }
  let resolveDone
  const done = new Promise((resolve) => {
    resolveDone = resolve
  })
  const finish = () => {
    state.headersSent = true
    state.writableEnded = true
    resolveDone(state)
  }
  const res = {
    get headersSent() {
      return state.headersSent
    },
    get writableEnded() {
      return state.writableEnded
    },
    writeHead(status, headers) {
      state.status = status
      state.headers = headers || {}
      state.headersSent = true
      return res
    },
    write(chunk) {
      if (chunk !== undefined && chunk !== null) state.body += String(chunk)
      state.headersSent = true
      return true
    },
    end(chunk) {
      if (chunk !== undefined && chunk !== null) state.body += String(chunk)
      if (!state.writableEnded) finish()
      return res
    },
    on() {
      return res
    },
    once() {
      return res
    },
    off() {
      return res
    },
    removeListener() {
      return res
    },
    emit() {
      return true
    },
    destroy() {
      if (!state.writableEnded) finish()
      return res
    },
  }
  return { res, state, done }
}

/** Minimal fake request backed by a Readable stream. */
export function makeRequest({
  url = '/ziwei/ai',
  method = 'POST',
  headers = {},
  body = '',
  remoteAddress = '127.0.0.1',
} = {}) {
  const req = Readable.from(body ? [Buffer.from(body)] : [])
  req.url = url
  req.method = method
  req.headers = headers
  req.socket = { remoteAddress }
  return req
}
