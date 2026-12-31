const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { repository, sensitive, push } = require('../src/main/github')
const { browserArgs } = require('../src/main/runtime')
const detect = require('../src/main/detect')
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-test-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}
test('Vite config and mixed lockfiles prefer available npm over missing Bun', async (t) => {
  const dir = await fixture(t)
  for (const [name, contents] of Object.entries({
    'package.json': '{"scripts":{"dev":"vite dev"}}',
    'bun.lock': '',
    'package-lock.json': '',
    'vite.config.ts': 'export default { server: { port: 3000 } }',
  }))
    await fs.writeFile(path.join(dir, name), contents)
  const result = await detect(dir, (m) => m === 'npm')
  assert.equal(result.command, 'npm.cmd run dev')
  assert.equal(result.url, 'http://localhost:3000')
  assert.equal((await detect(dir, () => false)).command, '')
})
test('separate browser profiles are explicit', () => {
  assert.ok(
    browserArgs('Chrome', 'C:/QA profile', 'about:blank').includes('--user-data-dir=C:/QA profile'),
  )
  assert.deepEqual(browserArgs('Firefox', 'C:/QA', 'about:blank').slice(0, 3), [
    '-no-remote',
    '-profile',
    'C:/QA',
  ])
})
test('GitHub URL and sensitive file checks', () => {
  assert.equal(repository('https://github.com/test/demo'), 'https://github.com/test/demo.git')
  for (const value of [
    'file://repo',
    'https://github.com.fake/test/repo',
    'https://user@github.com/test/demo',
    'https://github.com/test/demo?token=x',
  ])
    assert.throws(() => repository(value))
  for (const file of [
    '.env',
    'src/.env.local',
    'src/key.pem',
    'node_modules/a',
    'config/credentials.json',
  ])
    assert.ok(sensitive(file))
})
test('cancelling GitHub review leaves files unstaged and sends nothing', async (t) => {
  const dir = await fixture(t)
  const git = (...args) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true })
  git('init', '-b', 'main')
  await fs.writeFile(path.join(dir, 'sample.txt'), 'demo')
  const url = 'https://github.com/example/project'
  let detail
  const result = await push(dir, url, 'Example', async (_, text) => {
    detail = text
    return false
  })
  assert.match(detail, /sample.txt/)
  assert.match(detail, /git push/)
  assert.equal(result, 'Push cancelled.')
  assert.match(git('status', '--short'), /^\?\? sample.txt/)
  await fs.writeFile(path.join(dir, '.env'), 'example')
  assert.match(
    await push(dir, url, 'Example', () => {
      throw Error('should block')
    }),
    /sensitive/,
  )
})

test('one browser window with unique tabs', () => {
  const urls = ['https://example.org', 'https://example.com', 'https://example.org']
  const args = browserArgs('Edge', 'D:/QA', urls)
  assert.equal(args.filter((s) => s === '--new-window').length, 1)
  assert.deepEqual(args.slice(-2), urls.slice(0, 2))
  assert.deepEqual(browserArgs('Firefox', 'D:/QA', urls).slice(-4), [
    '-new-window',
    urls[0],
    '-new-tab',
    urls[1],
  ])
})
test('choose configured push remote instead of origin and omit credentials', async (t) => {
  const dir = await fixture(t)
  const git = (...args) => execFileSync('git', args, { cwd: dir, windowsHide: true })
  git('init', '-b', 'main')
  git('remote', 'add', 'origin', 'https://github.com/upstream/example.git')
  git('remote', 'add', 'mine', 'https://username@github.com/myaccount/example.git')
  git('config', 'branch.main.remote', 'mine')
  const info = await require('../src/main/github').status(dir)
  assert.equal(info.origin, 'https://github.com/myaccount/example.git')
  assert.equal(info.options.length, 2)
  assert.ok(!JSON.stringify(info).includes('username@'))
})

test('one to eight layout slots cover the screen work area', () => {
  const { rectangle } = require('../src/main/windows')
  const area = { x: 10, y: 20, width: 1333, height: 705 }
  for (let n = 1; n <= 8; n++) {
    let total = 0
    for (let i = 0; i < n; i++) {
      const [x, y, w, h] = rectangle(n, i, area)
      assert.ok(x >= 10 && y >= 20 && x + w <= 1343 && y + h <= 725)
      total += w * h
    }
    assert.equal(total, area.width * area.height)
  }
})
test('dependency checks list missing packages without installing', async (t) => {
  const dir = await fixture(t)
  await fs.writeFile(path.join(dir, 'package.json'), '{"dependencies":{"missing-example":"1.0.0"}}')
  const [row] = await require('../src/main/dependencies').check(dir)
  assert.deepEqual(row.missing, ['missing-example'])
  assert.deepEqual(await fs.readdir(dir), ['package.json'])
})
