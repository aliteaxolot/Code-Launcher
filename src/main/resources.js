const { ps } = require('./windows')

// One process tree snapshot and one CPU sampling interval for the whole session.
async function resources(roots, run = (script) => ps(script, 30000)) {
  if (!roots.length) return []
  const identities = roots.map(({ pid, ticks }) => {
    if (!Number.isSafeInteger(pid) || pid < 1 || !/^\d+$/.test(ticks))
      throw Error('Invalid terminal')
    return '@{id=' + pid + ';ticks=' + ticks + '}'
  })
  const output = await run(`
    $ErrorActionPreference='Stop'
    $roots=@(${identities.join(',')})
    $tree=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate
    $children=@{}
    foreach($entry in $tree){
      $parent=[int]$entry.ParentProcessId
      $children[$parent]=@($children[$parent])+@($entry)
    }
    $samples=@()
    foreach($root in $roots){
      $shell=Get-Process -Id $root.id -ErrorAction SilentlyContinue
      if (!$shell -or $shell.StartTime.Ticks -ne $root.ticks){continue}
      $queue=@($shell)
      $seen=@{}
      for($i=0;$i -lt $queue.Count;$i++){
        $proc=$queue[$i]
        if($seen[$proc.Id] -or $proc.HasExited){continue}
        $seen[$proc.Id]=$true
        try {
          $samples+=@{root=$root.id;proc=$proc;cpu=$proc.TotalProcessorTime.TotalMilliseconds}
          foreach($child in $children[$proc.Id]){
            if($child.CreationDate -lt $proc.StartTime.AddMilliseconds(-1)){continue}
            $sub=Get-Process -Id $child.ProcessId -ErrorAction SilentlyContinue
            if($sub -and [Math]::Abs(($sub.StartTime-$child.CreationDate).TotalMilliseconds) -lt 2){$queue+=$sub}
          }
        }catch{continue}
      }
    }
    $clock=[Diagnostics.Stopwatch]::StartNew()
    Start-Sleep -Milliseconds 650
    $rows=@(foreach($sample in $samples){
      $proc=$sample.proc
      try{
        $proc.Refresh()
        if($proc.HasExited){continue}
        $delta=$proc.TotalProcessorTime.TotalMilliseconds-$sample.cpu
        @{root=$sample.root;ram=$proc.WorkingSet64;cpu=100*$delta/$clock.Elapsed.TotalMilliseconds/[Environment]::ProcessorCount}
      }catch{continue}
    })
    ConvertTo-Json -Compress -InputObject $rows
  `)
  const rows = JSON.parse(output)
  return roots.map(({ pid, name }) => {
    const family = rows.filter((row) => row.root === pid)
    return {
      pid,
      name,
      count: family.length,
      cpu: family.reduce((n, r) => n + r.cpu, 0),
      ram: family.reduce((n, r) => n + r.ram, 0),
    }
  })
}
module.exports = { resources }
