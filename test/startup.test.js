const { test } = require('node:test')
const assert = require('node:assert/strict')
const { startupPlan, runOrdered, waitForPort } = require('../src/main/startup')
const { resources } = require('../src/main/resources')
const { ps, ports } = require('../src/main/windows')
const { tracked } = require('../src/main/session')
const plan = startupPlan('server\nclient', ['3000'])
test('ordered commands use their own terminal for readiness', async () => {
  const events = []
  await runOrdered(
    plan,
    new AbortController().signal,
    async (t) => {
      events.push(t.command)
      return t
    },
    () => {},
    async (root, port) => {
      events.push(root.command + port)
      return true
    },
  )
  assert.deepEqual(events, ['server', 'server3000', 'client'])
  assert.throws(() => startupPlan('a\nb', ['65536']))
  assert.ok(!startupPlan('a\nb')[0].port)
})
test('timeouts and cancellation prevent dependent launches', async () => {
  for (const cancel of [true, false]) {
    const started = []
    const controller = new AbortController()
    const run = runOrdered(
      plan,
      controller.signal,
      async (t) => started.push(t.command),
      () => {},
      async () => {
        if (cancel) controller.abort()
        return false
      },
    )
    if (cancel) await run
    else await assert.rejects(run, /Timed out/)
    assert.deepEqual(started, ['server'])
  }
})
test('resource totals stay grouped by terminal', async () => {
  const result = await resources(
    [
      { pid: 9, ticks: '123' },
      { pid: 10, ticks: '456' },
    ],
    async () =>
      JSON.stringify([
        { root: 9, cpu: 1, ram: 100 },
        { root: 9, cpu: 2, ram: 200 },
      ]),
  )
  assert.equal(result[0].cpu, 3)
  assert.equal(result[0].ram, 300)
  assert.equal(result[1].count, 0)
})
test(
  'Windows reports live memory and finds the test server port',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const server = require('node:net').createServer()
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    t.after(() => server.close())
    const root = {
      pid: process.pid,
      ticks: await ps('(Get-Process -Id ' + process.pid + ').StartTime.Ticks'),
    }
    tracked.add(root)
    t.after(() => tracked.delete(root))
    const [row] = await resources([root])
    assert.ok(row.ram > 0 && row.cpu >= 0)
    assert.ok(
      await waitForPort(root, server.address().port, new AbortController().signal, ports, 12000),
    )
  },
)
