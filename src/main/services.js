const { missing } = require('./runtime')
const { ps } = require('./windows')

function projectTasks(text, check = missing) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (!lines.length || lines.length > 8) throw Error('Enter 1 to 8 commands, one per line.')
  return lines.map((command, index) => {
    if (/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(command))
      throw Error('Invalid character on command ' + (index + 1))
    const error = check(command)
    if (error) throw Error('Command ' + (index + 1) + ': ' + error)
    return {
      command,
      name: lines.length === 1 ? 'Project' : 'Project ' + (index + 1),
      project: true,
    }
  })
}

function portNumber(value) {
  if (!/^\d{1,5}$/.test(String(value)) || +value < 1 || +value > 65535)
    throw Error('Enter a TCP port from 1 to 65535.')
  return Number(value)
}

// Only offer to stop development runtimes owned by the current user.
async function inspectPort(value, expected, run = ps) {
  const port = portNumber(value)
  if (
    expected &&
    (!Number.isSafeInteger(expected.pid) || expected.pid <= 4 || !/^\d+$/.test(expected.ticks))
  )
    throw Error('Invalid listener.')
  const script = `
    $ErrorActionPreference='Stop'
    $owners=@(Get-NetTCPConnection -State Listen | Where-Object LocalPort -eq ${port} | Select-Object -ExpandProperty OwningProcess -Unique)
    if (!$owners.Count) { Write-Output '{}'; exit 0 }
    if ($owners.Count -ne 1) { throw 'Multiple owners' }
    $p=Get-Process -Id $owners[0]
    $allowed=$false
    if ($p.ProcessName -in @('node','python','pythonw','bun','deno','dotnet','java','php','ruby','uvicorn')) {
      $info=Get-CimInstance Win32_Process -Filter ("ProcessId="+$p.Id)
      $owner=Invoke-CimMethod -InputObject $info -MethodName GetOwnerSid
      $allowed=($owner.Sid -eq [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) -and ($p.SessionId -eq (Get-Process -Id $PID).SessionId)
    }
    if ($allowed) { $null=$p.Handle; $ticks=$p.StartTime.Ticks.ToString() }
    ${
      expected
        ? `
      if (!$allowed -or $p.Id -ne ${expected.pid} -or $ticks -ne '${expected.ticks}' -or $p.HasExited) {throw 'Listener changed'}
      $p.Kill()
      $null=$p.WaitForExit(3000)
    `
        : ''
    }
    @{pid=$p.Id;name=$p.ProcessName;allowed=$allowed;ticks=$ticks} | ConvertTo-Json -Compress
  `
  try {
    return { port, ...JSON.parse(await run(script)) }
  } catch {
    throw Error('Cannot verify a single listener or its owner. Check the port again.')
  }
}

async function freePort(snapshot, ask, inspect = inspectPort) {
  const owner = await inspect(snapshot.port)
  if (!owner.allowed || owner.pid !== snapshot.pid || owner.ticks !== snapshot.ticks)
    throw Error('Listener changed or protected. Check the port again.')
  if (
    !(await ask(
      'Free TCP port ' + owner.port + '?',
      owner.name +
        ' (PID ' +
        owner.pid +
        ') will stop immediately. This may affect another project, interrupt work and close its other ports. A supervisor may restart it.',
      'Stop process',
    ))
  )
    return 'Cancelled.'
  await inspect(owner.port, owner)
  return (await inspect(owner.port)).pid
    ? 'Port is still in use.'
    : 'Port ' + owner.port + ' is free. Start or restart your commands to use it.'
}
module.exports = { projectTasks, portNumber, inspectPort, freePort }
