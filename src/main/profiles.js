const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { missing } = require('./runtime')
const detect = require('./detect')
async function read(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch (e) {
    if (e.code === 'ENOENT') return fallback
    throw e
  }
}
async function write(file, data) {
  await fs.writeFile(file + '.tmp', JSON.stringify(data, null, 2))
  await fs.rename(file + '.tmp', file)
}
function key(dir) {
  return createHash('sha256').update(dir).digest('hex')
}
async function load(base, dir, name) {
  const file = path.join(base, key(dir) + '.json')
  const project = await detect(dir)
  const saved = await read(file, {})
  const profiles = saved.profiles || [{ name: 'Default', ...saved }]
  const current = profiles.find((p) => p.name === (name || saved.active)) || profiles[0]
  const override = current.override && !missing(current.override) ? current.override : ''
  return {
    file,
    profiles,
    current,
    project,
    command: override || project.command,
    edited: !!override,
  }
}
module.exports = { read, write, key, load }
