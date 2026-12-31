const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { webAddress, waitForServer, action, describe } = require('../src/main/launch')

test('only check local servers and only open web links', () => {
  for (const url of [
    'https://example.org',
    'http://localhost.example.org',
    'file:///test',
    'http://localhost@external.test',
  ])
    assert.throws(() => webAddress(url, true))
  assert.throws(() => webAddress('javascript:alert(1)'))
})

test('wait for the local server to finish starting', async (t) => {
  let requests = 0
  const server = http.createServer((req, res) => {
    res.writeHead(++requests === 1 ? 503 : 200)
    res.end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  assert.ok(await waitForServer('http://127.0.0.1:' + server.address().port, 4000))
  assert.equal(requests, 2)
})

test('editor preview includes the project folder', () => {
  assert.equal(
    describe(action({ file: 'C:/Code.exe', editor: true }, 'D:/my app')),
    '"C:/Code.exe" "D:/my app"',
  )
})

test('shared app handoff removes the original process from Close all', () => {
  const { EventEmitter } = require('node:events')
  const { trackApp, tracked } = require('../src/main/session')
  const child = new EventEmitter()
  trackApp(child, 'Sample')
  assert.equal(tracked.size, 1)
  child.emit('exit')
  assert.equal(tracked.size, 0)
})

test('reject invalid terminal identities', () => {
  const { trackTerminal } = require('../src/main/session')
  assert.throws(() => trackTerminal('invalid', 'test'))
})

test('cancel a pending server check', async () => {
  const controller = new AbortController()
  controller.abort()
  assert.equal(await waitForServer('http://localhost:3000', 60000, controller.signal), false)
})
