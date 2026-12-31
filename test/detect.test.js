const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const detect = require('../src/main/detect')

for (const [name, files, expected] of [
  ['Node', { 'package.json': '{"scripts":{"dev":"vite"}}' }, 'npm.cmd run dev'],
  ['start', { 'package.json': '{"scripts":{"start":"node ."}}' }, 'npm.cmd start'],
  ['broken JSON', { 'package.json': '{' }, ''],
  ['Python', { 'requirements.txt': '', 'main.py': '' }, 'python main.py'],
  ['website', { 'index.html': '' }, 'python -m http.server 8000 --bind 127.0.0.1'],
  ['quoted app', { "Tom's app.exe": '' }, "& '.\\Tom''s app.exe'"],
  ['multiple apps', { 'a.exe': '', 'b.exe': '' }, ''],
  ['unknown', {}, ''],
]) {
  test(name, async (t) => {
    const dir = await fs.mkdtemp(path.join(__dirname, 'test-'))
    t.after(() => fs.rm(dir, { recursive: true }))
    for (const [file, text] of Object.entries(files)) await fs.writeFile(path.join(dir, file), text)
    assert.equal((await detect(dir)).command, expected)
  })
}

test('detect package manager and explicit server port', async (t) => {
  const dir = await fs.mkdtemp(path.join(__dirname, 'test-'))
  t.after(() => fs.rm(dir, { recursive: true }))
  await fs.writeFile(
    path.join(dir, 'package.json'),
    JSON.stringify({ scripts: { dev: 'vite --port 4160' } }),
  )
  await fs.writeFile(path.join(dir, 'pnpm-lock.yaml'), '')
  const result = await detect(dir, () => true)
  assert.equal(result.command, 'pnpm run dev')
  assert.equal(result.url, 'http://localhost:4160')
})

for (const [script, expected] of [
  ['electron .', false],
  ['vite dev', true],
  ['node tools.js --port 8888', false],
]) {
  test('website controls: ' + script, async (t) => {
    const dir = await fs.mkdtemp(path.join(__dirname, 'test-'))
    t.after(() => fs.rm(dir, { recursive: true }))
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ scripts: { dev: script } }))
    await fs.writeFile(path.join(dir, 'index.html'), '')
    const data = await detect(dir, () => true)
    assert.equal(data.website, expected)
    if (!expected) assert.equal(data.url, '')
  })
}
