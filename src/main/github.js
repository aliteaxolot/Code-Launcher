const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const fs = require('node:fs')
const path = require('node:path')
const { locate } = require('./runtime')
const run = promisify(execFile)

function repository(input) {
  const match = /^https:\/\/github\.com\/([a-z0-9-]+)\/([a-z0-9_.-]+)\/?$/i.exec(input.trim())
  if (!match || /^\.+$/.test(match[2])) throw Error('Use https://github.com/owner/repository.')
  return 'https://github.com/' + match[1] + '/' + match[2].replace(/\.git$/i, '') + '.git'
}
function sensitive(file) {
  return /(^|\/)(\.env($|\.)|\.npmrc$|\.ssh\/|\.aws\/|node_modules\/|\.venv\/|id_rsa|id_ed25519|credentials|secrets?\.|.*\.(pem|pfx|key|p12)$)/i.test(
    file,
  )
}
async function git(cwd, ...args) {
  const file = locate('git')
  if (!file) throw Error('Install Git for Windows to use GitHub.')
  const result = await run(file, ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], {
    cwd,
    windowsHide: true,
    timeout: 180000,
    maxBuffer: 8 * 1024 * 1024,
  })
  return result.stdout.trimEnd()
}
async function destinations(dir, branch) {
  const config = (key) => git(dir, 'config', '--get', key).catch(() => '')
  const [push, defaultPush, upstream, names] = await Promise.all([
    config('branch.' + branch + '.pushRemote'),
    config('remote.pushDefault'),
    config('branch.' + branch + '.remote'),
    git(dir, 'remote'),
  ])
  const preferred = push || defaultPush || upstream
  const options = []
  for (const name of names.split(/\r?\n/).filter((n) => n && !n.startsWith('-'))) {
    const raw = await git(dir, 'remote', 'get-url', '--push', '--all', name)
    for (const remote of raw.split(/\r?\n/)) {
      const https = remote.replace(
        /^(git@github\.com:|ssh:\/\/git@github\.com\/)/i,
        'https://github.com/',
      )
      try {
        const parsed = new URL(https)
        if (parsed.origin !== 'https://github.com') continue
        options.push({ name, url: repository(parsed.origin + parsed.pathname) })
      } catch {}
    }
  }
  const matches = preferred ? options.filter((item) => item.name === preferred) : options
  return { options, preferred, origin: matches.length === 1 ? matches[0].url : '' }
}
async function status(dir) {
  if (!locate('git')) return { label: 'Git unavailable' }
  if (!fs.existsSync(path.join(dir, '.git'))) return { label: 'No repository in this folder' }
  const branch = await git(dir, 'symbolic-ref', '--short', 'HEAD')
  const raw = await git(
    dir,
    'status',
    '--porcelain=v1',
    '-z',
    '--no-renames',
    '--untracked-files=all',
  )
  const files = raw
    .split('\0')
    .filter(Boolean)
    .map((line) => line.slice(3))
  const targets = await destinations(dir, branch)
  return {
    branch,
    files,
    raw,
    label: branch + ' · ' + (files.length ? files.length + ' changes' : 'clean'),
    ...targets,
  }
}
async function push(dir, input, message, ask) {
  const url = repository(input)
  const cancel = 'Push cancelled.'
  if (!fs.existsSync(path.join(dir, '.git'))) {
    if (await git(dir, 'rev-parse', '--show-toplevel').catch(() => ''))
      return 'Choose the root of the existing Git repository.'
    if (
      !(await ask(
        'Create a Git repository here?',
        dir + '\n\ngit init -b main\nNo files are sent yet.',
        'Initialize',
      ))
    )
      return cancel
    await git(dir, 'init', '-b', 'main')
  }
  const info = await status(dir)
  const branch = info.branch
  if (!branch) return info.label
  if ((await git(dir, 'ls-remote', '--get-url', url)) !== url)
    return 'Git redirects this URL. Review your Git settings first.'
  const prior = await git(dir, 'rev-parse', '--verify', 'HEAD').catch(() => '')
  const blocked = info.files.filter(sensitive)
  if (blocked.length)
    return (
      'Review sensitive or generated files before pushing: ' +
      blocked.slice(0, 3).join(', ') +
      '. Check .gitignore.'
    )
  if (info.files.length && !message.trim()) return 'Write a commit message first.'
  if (!prior && !info.files.length) return 'No files to publish.'
  if (info.files.length > 300)
    return 'Over 300 changes. Review generated files and .gitignore before publishing.'
  const commands = info.files.length
    ? ['git add -A', 'git commit -m ' + JSON.stringify(message)]
    : []
  commands.push('git push ' + url + ' HEAD:refs/heads/' + branch)
  const details = [
    dir,
    'Destination: ' + url,
    'Branch: ' + branch,
    'This publishes the entire branch history. Check for secrets, including earlier commits. A public repo is visible to everyone.',
    ...commands,
    'Changed files (' + info.files.length + ')',
    ...info.files,
  ].join('\n')
  if (!(await ask('Publish to GitHub?', details, 'Commit and push', true))) return cancel
  const accounts = await git(dir, 'credential-manager', 'github', 'list', '--no-ui').catch(
    () => null,
  )
  if (accounts !== null && !accounts.trim()) {
    if (
      !(await ask(
        'Sign in to GitHub?',
        'Git Credential Manager will open your browser. Your password stays out of Code Launcher.',
        'Sign in',
      ))
    )
      return cancel
    await git(dir, 'credential-manager', 'github', 'login', '--browser')
  }
  const now = await status(dir)
  if (
    now.raw !== info.raw ||
    now.branch !== branch ||
    prior !== (await git(dir, 'rev-parse', '--verify', 'HEAD').catch(() => ''))
  )
    return 'Project changed. Review the push again.'
  if (info.files.length) {
    await git(dir, 'add', '-A')
    const staged = (await git(dir, 'diff', '--cached', '--name-only', '--no-renames', '-z'))
      .split('\0')
      .filter(Boolean)
    if (staged.some((file) => !info.files.includes(file) || sensitive(file)))
      return 'The staged list changed. Review Git status before retrying.'
    await git(dir, 'commit', '-m', message.trim())
  }
  await git(dir, 'push', url, 'HEAD:refs/heads/' + branch)
  return 'Pushed ' + branch + ' to GitHub.'
}
async function clone(parent, url, dir) {
  if ((await git(parent, 'ls-remote', '--get-url', url)) !== url)
    throw Error('Git redirects this address. Check Git configuration.')
  await git(parent, 'clone', '--', url, dir)
}
module.exports = { clone, status, push, repository, sensitive }
