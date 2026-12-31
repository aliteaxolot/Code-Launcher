const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { powershell } = require('./tools')
const run = promisify(execFile)
const tracked = new Set()

// Keep handles to directly launched apps. Shared apps often hand off and exit.
function trackApp(child, name, role, id) {
  const item = { child, name, role, id, deadline: Date.now() }
  tracked.add(item)
  child.once('exit', () => tracked.delete(item))
}

function trackTerminal(identity, name, project = false) {
  const pair = /^(\d+):(\d+)$/.exec(identity.trim())
  if (!pair) throw Error('Unknown terminal')
  const item = { name, project, pid: Number(pair[1]), ticks: pair[2] }
  tracked.add(item)
  return item
}

function projectTerminals() {
  return [...tracked].filter((item) => item.project)
}
function projectTerminal() {
  return projectTerminals()[0]
}
async function closeTracked(onlyProject = false) {
  const skipped = []
  for (const item of [...tracked]) {
    if (onlyProject && !item.project) continue
    const id = item.child?.pid || item.pid
    if (item.child && item.child.exitCode !== null) {
      tracked.delete(item)
      continue
    }
    // Check creation time before stopping a terminal tree. GUI apps can prompt to save.
    const script =
      '$p=Get-Process -Id ' +
      id +
      ' -ErrorAction SilentlyContinue; if (!$p) {exit 0}; ' +
      (item.child
        ? 'if (([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds() -gt ' +
          item.deadline +
          ') {exit 0}; if (!$p.CloseMainWindow()) {exit 1}'
        : 'if ($p.StartTime.Ticks -eq ' +
          item.ticks +
          ') { & "$env:SystemRoot\\System32\\taskkill.exe" /PID ' +
          id +
          ' /T /F; exit $LASTEXITCODE }')
    try {
      await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
        windowsHide: true,
        cwd: process.env.SystemRoot,
        timeout: 8000,
      })
      tracked.delete(item)
    } catch {
      skipped.push(item.name)
    }
  }
  return skipped
}
module.exports = {
  projectTerminals,
  tracked,
  trackApp,
  trackTerminal,
  closeTracked,
  projectTerminal,
}
