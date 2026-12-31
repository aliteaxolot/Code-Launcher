const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { setTimeout: delay } = require('node:timers/promises')
const { powershell } = require('./tools')
const { tracked } = require('./session')
const run = promisify(execFile)
async function ps(script, timeout = 15000) {
  return (
    await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
      cwd: process.env.SystemRoot,
      windowsHide: true,
      timeout,
    })
  ).stdout.trim()
}

// Restrict automatic port selection to descendants of this session's terminal.
async function ports(root) {
  const roots = [root].flat().filter(item => tracked.has(item))
  if (!roots.length) return []
  const identities=roots.map(item=>'@{id='+item.pid+';ticks='+item.ticks+'}')
  const output = await ps(`
    $ids=@{}
    foreach($root in @(${identities.join(',')})){
      $p=Get-Process -Id $root.id -ErrorAction SilentlyContinue
      if($p -and $p.StartTime.Ticks -eq $root.ticks){$ids[[int]$p.Id]=$true}
    }
    if(!$ids.Count){exit 0}
    $all=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId -ErrorAction Stop
    do {
      $old=$ids.Count
      foreach($proc in $all){
        if($ids[[int]$proc.ParentProcessId]){$ids[[int]$proc.ProcessId]=$true}
      }
    } while ($old -lt $ids.Count)
    Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object {$ids[[int]$_.OwningProcess]} | Select-Object -ExpandProperty LocalPort -Unique
    exit 0
  `,30000)
  return output
    .split(/\s+/)
    .map(Number)
    .filter((n) => n > 0 && n <= 65535)
}
async function serverAddress(address, root, signal, automatic) {
  const end = Date.now() + 60000
  while (!signal.aborted && Date.now() < end) {
    let candidates = [address]
    if (automatic && root) {
      const found = await ports(root).catch(() => [])
      if (found) {
        const preferred = Number(new URL(address).port || 80)
        candidates = found.includes(preferred)
          ? [address]
          : found.length === 1 && (!Array.isArray(root) || root.length === 1)
            ? ['http://localhost:' + found[0] + '/']
            : []
      }
    }
    for (const value of candidates) {
      if (signal.aborted) return
      try {
        const response = await fetch(value, {
          redirect: 'manual',
          signal: AbortSignal.timeout(1300),
        })
        await response.body?.cancel()
        if (response.status < 500) return value
      } catch {}
    }
    await delay(900)
  }
}

// Only arrange windows attached to processes we started.
function rectangle(count, index, area) {
  const rows = count <= 2 ? 1 : 2
  const top = Math.ceil(count / rows)
  const row = index < top ? 0 : 1
  const cols = row ? count - top : top
  const col = index % top
  const x = Math.round((area.width * col) / cols),
    y = Math.round((area.height * row) / rows)
  return [
    area.x + x,
    area.y + y,
    Math.round((area.width * (col + 1)) / cols) - x,
    Math.round((area.height * (row + 1)) / rows) - y,
  ]
}
async function arrange(layout, area, slots = []) {
  const legacy = ['left', 'right'].includes(layout)
  const count = legacy ? 2 : Number(layout)
  if (!Number.isInteger(count) || count < 1 || count > 8) return 'Choose a layout first.'
  const entries = [...tracked].filter(
    (t) => t.child && (legacy ? ['editor', 'browser'].includes(t.role) : slots.includes(t.id)),
  )
  if (!entries.length) return 'No independently launched windows available for this layout.'
  const commands = entries.map((t) => {
    const index = legacy
      ? (layout === 'left') === (t.role === 'editor')
        ? 0
        : 1
      : slots.indexOf(t.id)
    const bounds = rectangle(count, index, area)
    return (
      '$p=Get-Process -Id ' +
      t.child.pid +
      ' -ErrorAction SilentlyContinue; if ($p -and ([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds() -le ' +
      t.deadline +
      ' -and $p.MainWindowHandle) { [Tile]::ShowWindow($p.MainWindowHandle,9) | Out-Null; [Tile]::MoveWindow($p.MainWindowHandle,' +
      bounds.join(',') +
      ',$true) }'
    )
  })
  const result = await ps(
    'Add-Type -Name Tile -Namespace Win -MemberDefinition \'[DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int height,bool paint); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int n);\'; ' +
      commands.join('; ').replaceAll('[Tile]', '[Win.Tile]'),
  )
  return result.includes('True') ? '' : 'Windows could not be arranged. Try again once they open.'
}
module.exports = { ps, rectangle, ports, serverAddress, arrange }
