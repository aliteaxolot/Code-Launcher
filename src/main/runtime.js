const fs = require('node:fs')
const path = require('node:path')
const env = process.env

function locate(name) {
  const dirs = env.PATH.split(';')
    .map((s) => s.replaceAll('"', ''))
    .filter((d) => /^[A-Z]:\\/i.test(d))
  for (const dir of dirs) {
    for (const ext of ['.exe', '.cmd', '.bat']) {
      const file = path.join(dir, name + ext)
      if (name === 'python' && /\\WindowsApps\\/i.test(file)) continue
      try {
        if (fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return file
      } catch {}
    }
  }
}
const available = (name) => !!locate(name)
function missing(command) {
  const exe = command
    .match(/^(npm|node|npx|bun|pnpm|yarn|python|py)(?:\.cmd|\.exe)?(?:\s|$)/i)?.[1]
    ?.toLowerCase()
  if (!exe) return ''
  if (['node', 'npm', 'npx'].includes(exe) && !available('node'))
    return 'Node.js is not installed or missing from PATH.'
  return available(exe) ? '' : exe + ' is unavailable. Check the command or PATH.'
}
function browserArgs(browser, profile, url) {
  const tabs = [...new Set([url].flat().filter(Boolean))]
  if (!tabs.length) tabs.push('about:blank')
  if (browser === 'Firefox')
    return [
      '-no-remote',
      '-profile',
      profile,
      '-new-window',
      tabs[0],
      ...tabs.slice(1).flatMap((tab) => ['-new-tab', tab]),
    ]
  return [
    '--user-data-dir=' + profile,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-mode',
    '--new-window',
    ...tabs,
  ]
}
module.exports = { locate, available, missing, browserArgs }
