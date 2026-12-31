const { test } = require('node:test')
const assert = require('node:assert/strict')
const { projectTasks, portNumber, freePort } = require('../src/main/services')
const { monitoredCommand } = require('../src/main/launch')
const { ps } = require('../src/main/windows')
const fs = require('node:fs/promises')
const path = require('node:path')

test('split and validate all commands before launch', () => {
  const tasks = projectTasks(' first\r\n\nsecond ', () => null)
  assert.deepEqual(
    tasks.map((t) => t.command),
    ['first', 'second'],
  )
  assert.throws(() => projectTasks('x\n'.repeat(9)))
  assert.throws(() => projectTasks('x\ny', (c) => (c === 'y' ? 'missing' : '')), /Command 2/)
})
test('ports must be integers in range', () => {
  for (const p of [0, 65536, '3000;', 'abc', '1.2']) assert.throws(() => portNumber(p))
  assert.equal(portNumber('5173'), 5173)
})
test('cancelled, protected or replaced listeners never reach termination', async () => {
  const owner = { pid: 42, ticks: '123', allowed: true, port: 3000 }
  const inspect = async (port, expected) => {
    assert.equal(expected, undefined)
    return owner
  }
  assert.equal(await freePort(owner, () => false, inspect), 'Cancelled.')
  await assert.rejects(
    freePort({ ...owner, ticks: '124' }, () => true, inspect),
    /changed/,
  )
  await assert.rejects(
    freePort(
      owner,
      () => true,
      async () => ({ ...owner, allowed: false }),
    ),
    /protected/,
  )
})
test('confirmed release verifies the port again', async () => {
  const owner = { pid: 42, ticks: '123', allowed: true, port: 3000 }
  let stopped = false
  const result = await freePort(
    owner,
    () => true,
    async (port, expected) => {
      if (stopped) return { port }
      if (expected) {
        assert.deepEqual(expected, owner)
        stopped = true
      }
      return owner
    },
  )
  assert.match(result, /3000 is free/)
})
test(
  'PowerShell reports native exit codes and script failures',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const dir = await fs.mkdtemp(path.join(__dirname, 'status-'))
    t.after(() => fs.rm(dir, { recursive: true, force: true }))
    const file = path.join(dir, "test's result")
    for (const [cmd, code] of [
      ["Write-Output 'ok'", '0'],
      ['cmd.exe /c exit 7', '7'],
      ["throw 'sample'", '1'],
    ]) {
      await ps(monitoredCommand(cmd, file))
      assert.equal(await fs.readFile(file, 'utf8'), code)
    }
  },
)
