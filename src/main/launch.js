const { trackTerminal, trackApp, tracked } = require('./session')
const { spawn } = require('node:child_process')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { powershell } = require('./tools')

function webAddress(value, local = false) {
  const url = new URL(value)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    (local && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  )
    throw Error('Invalid address')
  return url.href
}

async function waitForServer(value, timeout = 60000, signal) {
  const url = webAddress(value, true)
  const end = Date.now() + timeout
  while (!signal?.aborted && Date.now() < end) {
    try {
      const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(1500) })
      await response.body?.cancel()
      if (response.status < 500) return true
    } catch {
      /* The server may still be starting. */
    }
    await delay(700)
  }
  return false
}

function action(item, folder) {
  if (item.url) return { url: webAddress(item.url) }
  if (item.cli) return { command: "& '" + item.cli.replaceAll("'", "''") + "'" }
  if (item.appId)
    return {
      file: path.join(process.env.SystemRoot, 'explorer.exe'),
      args: ['shell:AppsFolder\\' + item.appId],
    }
  return {
    file: item.file,
    role: item.editor ? 'editor' : 'app',
    args: item.editor ? [folder] : [],
  }
}

function describe(task) {
  if (task.command) return 'PowerShell: ' + task.command
  if (task.url) return 'Open ' + task.url
  return [task.file, ...task.args].map((arg) => '"' + arg + '"').join(' ')
}

function openApp(task) {
  return new Promise((resolve, reject) => {
    const child = spawn(task.file, task.args, {
      detached: true,
      stdio: 'ignore',
      cwd: path.dirname(task.file),
    })
    child.once('error', reject)
    child.once('spawn', () => {
      if (!task.file.toLowerCase().endsWith('explorer.exe'))
        trackApp(child, task.name, task.role, task.id)
      child.unref()
      resolve(child)
    })
  })
}

const disk = require('node:fs/promises')
function monitoredCommand(command, file) {
  const literal = file.replaceAll("'", "''")
  const script = Buffer.from(command, 'utf16le').toString('base64')
  return `$global:LASTEXITCODE=0
 try {
   $jobText=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('SETTING'))
   & ([scriptblock]::Create($jobText))
   $ok=$?
   $result=$LASTEXITCODE
   if (!$ok -and !$result) { $result=1 }
 } catch { $result=1; Write-Host $_ -ForegroundColor Red }
 [IO.File]::WriteAllText('DESTINATION',[string]$result)`
    .replace('SETTING', script)
    .replace('DESTINATION', () => literal)
}
function watchResult(item, file, onFailure) {
  const timer = setInterval(async () => {
    if (!tracked.has(item)) {
      clearInterval(timer)
      await disk.unlink(file).catch(() => {})
      return
    }
    const code = await disk.readFile(file, 'utf8').catch(() => null)
    if (!code || !/^-?\d+$/.test(code)) return
    clearInterval(timer)
    await disk.unlink(file).catch(() => {})
    if (tracked.has(item) && Number(code) !== 0) onFailure('Exit code ' + code)
  }, 1500)
  timer.unref()
}
function terminal(command, cwd, name, onFailure) {
  const file = path.join(
    require('node:os').tmpdir(),
    'launcher-' + require('node:crypto').randomUUID() + '.status',
  )

  // Use a fixed shell path and preserve quotes and spaces in the approved text.
  let check = ''
  if (/^(node|npm|npx)\b/i.test(command))
    check =
      "if (!(Get-Command node.exe -ErrorAction SilentlyContinue)) { Write-Host 'Node.js is not installed or is missing from PATH.'; return }\n"
  if (/^python\b/i.test(command))
    check =
      "if (!(Get-Command python.exe -ErrorAction SilentlyContinue)) { Write-Host 'Python is not installed or is missing from PATH.'; return }\n"
  const encoded = Buffer.from(
    onFailure ? monitoredCommand(command, file) : check + command,
    'utf16le',
  ).toString('base64')
  // Start-Process gives the visible terminal its own console and keyboard input.
  const shell = powershell
  const launch =
    "$proc = Start-Process -PassThru -ErrorAction Stop -FilePath (Join-Path $PSHOME 'powershell.exe') -WorkingDirectory (Get-Location).Path -ArgumentList '-NoLogo -NoProfile -NoExit -EncodedCommand " +
    encoded +
    "'; Write-Output ($proc.Id.ToString() + ':' + $proc.StartTime.Ticks)"
  return new Promise((resolve) => {
    const helper = spawn(shell, ['-NoProfile', '-NonInteractive', '-Command', launch], {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    let identity = ''
    helper.stdout.on('data', (data) => {
      identity += data
    })
    const error = 'Could not open PowerShell. Check that the folder still exists.'
    helper.once('error', () => resolve(error))
    helper.once('close', (code) => {
      if (!code) {
        try {
          const item = trackTerminal(identity, name, !!onFailure)
          if (onFailure) watchResult(item, file, onFailure)
        } catch {
          return resolve('Could not track PowerShell. Close it manually.')
        }
      }
      resolve(code === 0 ? 'PowerShell opened. Check that window for project output.' : error)
    })
  })
}
module.exports = {
  monitoredCommand,
  webAddress,
  waitForServer,
  action,
  describe,
  openApp,
  terminal,
}
