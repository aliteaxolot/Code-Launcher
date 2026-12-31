const el = (id) => document.getElementById(id)
const api = window.launcher
const statusLine = document.querySelector('footer')
const say = (text) => (statusLine.textContent = text)
let pageName = 'launch',
  website = false,
  kind = ''
let folder = '',
  edited = false,
  manualUrl = false,
  busy = false,
  session,
  resume,
  autoUrl = ''
const checked = () => [...document.querySelectorAll('input:checked')].map((i) => i.value)
const basename = (dir) => dir.split(/[\\/]/).pop() || dir
function state() {
  return {
    selected: checked(),
    name: el('profiles').value,
    browser: el('browserChoice').value,
    command: el('command').value,
    checks: startupChecks(),
    url: el('url').value,
    edited,
    manualUrl,
    slots: slots(),
    minutes: Number(el('minutes').value),
    layout: el('layout').value,
  }
}
function update() {
  el('loading').hidden = !busy && !session?.waiting
  el('browser').disabled = !website
  document.querySelector('.site').hidden = !website
  el('subnav').hidden = !folder || !['git', 'deps', 'monitor'].includes(pageName)
  el('empty').hidden = !!folder || pageName === 'settings'
  el('choices').hidden = !folder
  el('project').hidden = !folder || pageName === 'settings'
  el('deps').hidden = !folder || pageName !== 'deps'
  el('check').disabled = busy || !folder
  el('git').hidden = !folder || pageName !== 'git'
  el('start').hidden = !folder || pageName !== 'launch'
  el('browse').disabled = busy
  el('choices').disabled = busy || !folder
  el('commandRow').hidden = !el('run').checked
  el('browserRow').hidden = !el('browser').checked
  const count =
    document.querySelectorAll('#tabs input:checked').length + Number(el('browser').checked)
  el('tabSummary').textContent = count
    ? count + ' tab' + (count === 1 ? '' : 's') + ' in one window'
    : ''
  el('start').disabled = busy || !folder || !checked().length
  for (const id of ['pick', 'more', 'bind', 'resume', 'closeAll', 'tile']) el(id).disabled = busy
  for (const id of ['refresh', 'push']) el(id).disabled = busy || !folder
  el('controls').hidden = !session
  el('restart').disabled = busy || !session?.canRestart
  el('stop').disabled = busy || !session?.running
  el('resume').hidden = !resume || !!session
}
async function call(key, arg) {
  const result = await api[key](arg)
  if (result?.error) throw Error(result.error)
  return result
}
async function perform(fn) {
  if (busy) return
  busy = true
  update()
  try {
    const text = await fn()
    if (typeof text === 'string') say(text)
  } catch (e) {
    say(e.message)
  } finally {
    busy = false
    update()
  }
}
function tab(name) {
  if (name === 'info' && !folder) {
    say('Select a project or add a new one.')
    api.promptProject()
    return
  }
  if (name === 'info') name = 'git'
  pageName = name
  for (const button of document.querySelectorAll('[data-section]'))
    button.classList.toggle('active', button.dataset.section === name)
  if (name === 'monitor') refreshMonitor()
  for (const page of document.querySelectorAll('.page')) page.hidden = page.id !== name
  for (const button of document.querySelectorAll('nav button'))
    button.classList.toggle(
      'active',
      button.dataset.tab === (['git', 'deps', 'monitor'].includes(name) ? 'info' : name),
    )
  el('project').hidden = name === 'settings'
  update()
  document.querySelector('article').scrollTop = 0
}
for (const button of document.querySelectorAll('nav button'))
  button.onclick = () => tab(button.dataset.tab)
let appList = [],
  pins = [],
  totals = {},
  checkpointAt = 0
function render(items, selected) {
  appList = items
  el('groups').replaceChildren()
  el('tabs').replaceChildren()
  for (const group of ['IDEs', 'AI agents', 'Chatbots', 'Extras', 'Browser tabs']) {
    const entries = items.filter((i) => (i.url ? 'Browser tabs' : i.group) === group)
    if (!entries.length) continue
    const section = document.createElement('section')
    const title = document.createElement('h2')
    title.textContent = group
    if (group !== 'Browser tabs') section.append(title)
    for (const item of entries) {
      const label = document.createElement('label')
      const input = document.createElement('input')
      input.type = 'checkbox'
      input.value = item.id
      label.title = item.url || item.name
      const caption = document.createElement('span')
      caption.textContent =
        item.custom && item.url ? item.url.replace(/^https?:\/\//, '') : item.name
      label.dataset.tool = item.id
      label.append(input, caption)
      section.append(label)
    }
    el(group === 'Browser tabs' ? 'tabs' : 'groups').append(section)
  }
  for (const box of document.querySelectorAll('input[type=checkbox]'))
    box.checked = selected.includes(box.value)
}
let historyDirs = [],
  aliases = {},
  targetDir = '',
  removing = false
const projectTitle = (dir) => aliases[dir] || basename(dir)
function manage(dir) {
  if (busy) return
  targetDir = dir
  el('copyPath').classList.remove('copied')
  el('pin').textContent = pins.includes(dir) ? 'Unpin' : 'Pin'
  el('projectName').textContent = projectTitle(dir)
  el('projectPath').textContent = dir
  el('menu').hidden = false
  el('editName').hidden = true
  el('manage').showModal()
}
function matches() {
  const query = el('search').value.trim().toLowerCase()
  const results = el('matches')
  results.replaceChildren()
  for (const dir of historyDirs) {
    if (!(projectTitle(dir) + ' ' + dir).toLowerCase().includes(query)) continue
    const button = document.createElement('button')
    const path = document.createElement('small')
    path.textContent = dir + '  /  ' + duration(spent(dir))
    button.title = dir
    button.append(projectTitle(dir), path)
    projectActions(button, dir)
    results.append(button)
  }
  if (!results.childElementCount)
    results.textContent = query ? 'No matching projects.' : 'No recent projects yet.'
}
function searchProjects() {
  el('search').value = ''
  matches()
  el('library').showModal()
}
el('more').onclick = searchProjects
el('search').oninput = matches
el('done').onclick = () => el('library').close()
el('back').onclick = () => el('manage').close()
el('openRecent').onclick = () => {
  el('manage').close()
  el('library').close()
  openProject({ dir: targetDir })
}
function editProject(remove) {
  removing = remove
  el('menu').hidden = true
  el('editName').hidden = false
  el('alias').disabled = el('alias').hidden = remove
  el('alias').value = projectTitle(targetDir)
  el('explain').textContent = remove
    ? 'Delete this launcher entry? Your folder and saved profiles will stay on disk.'
    : 'Only the name in this launcher changes.'
  el('apply').textContent = remove ? 'Delete entry' : 'Save name'
  if (remove) el('undo').focus()
  else el('alias').select()
}
el('rename').onclick = () => editProject(false)
el('remove').onclick = () => editProject(true)
el('undo').onclick = () => el('manage').close()
el('editName').onsubmit = (e) => {
  e.preventDefault()
  const dir = targetDir,
    remove = removing,
    name = el('alias').value
  el('manage').close()
  perform(async () => {
    const result = await call('history', { dir, name, remove })
    pins = result.pins || []
    aliases = result.aliases
    resume = result.resume
    if (folder === dir && remove) {
      folder = ''
      tab('launch')
    }
    if (folder) el('folder').textContent = projectTitle(folder)
    if (session) el('session').textContent = projectTitle(session.dir) + ' / ' + session.name
    recent(result.recent)
    matches()
    return remove ? 'Removed from Recent.' : 'Name saved.'
  })
}
function projectActions(button, dir) {
  button.onclick = () => {
    el('library').close()
    openProject({ dir })
  }
  button.oncontextmenu = (e) => {
    e.preventDefault()
    manage(dir)
  }
}
function fitList() {
  const space = el('listArea').clientHeight
  const more = historyDirs.length * 36 > space
  el('more').hidden = !more
  const limit = Math.floor((space - (more ? 34 : 0)) / 36)
  ;[...el('recent').children].forEach((item, index) => (item.hidden = more && index >= limit))
}
new ResizeObserver(fitList).observe(el('listArea'))
function recent(dirs) {
  historyDirs = dirs
  el('recent').replaceChildren()
  for (const dir of [
    ...pins.filter((d) => dirs.includes(d)),
    ...dirs.filter((d) => !pins.includes(d)),
  ]) {
    const button = document.createElement('button')
    const text = document.createElement('span')
    text.textContent = projectTitle(dir)
    button.append(text)
    button.title = dir
    button.classList.toggle('current', dir === folder)
    if (pins.includes(dir)) {
      const pin = document.createElement('i')
      pin.title = 'Pinned'
      pin.innerHTML =
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="m15 2 7 7-2 2-2-1-5 5v4l-2 1-3-4-6 6 5-7-3-3 1-2h4l5-5-1-2z"/></svg>'
      button.append(pin)
    }
    projectActions(button, dir)
    el('recent').append(button)
  }
  if (!dirs.length) el('recent').textContent = 'No projects yet'
  fitList()
}
function profiles(names, name) {
  el('profiles').replaceChildren(...names.map((n) => new Option(n, n)))
  el('profiles').value = name
}
function openProject(which) {
  return perform(async () => {
    const p = await call('pick', which)
    if (!p) return 'Cancelled.'
    folder = p.folder
    website = p.website
    kind = p.command || p.hint ? p.type : 'Unknown project'
    el('kind').textContent = kind + (website && p.autoUrl ? ' / ' + p.autoUrl : '')
    if (!website) p.selected = p.selected?.filter((id) => id !== 'browser')
    edited = p.edited
    manualUrl = !!p.manualUrl
    autoUrl = p.autoUrl || ''
    el('folder').textContent = projectTitle(folder)
    el('path').textContent = folder
    el('command').value = p.command
    drawChecks(p.checks || [])
    el('command').placeholder = p.command ? 'PowerShell command' : p.hint || p.type
    el('command').title = p.type
    el('type').textContent = p.type
    el('browserChoice').value = p.browser || ''
    if (!el('browserChoice').value)
      el('browserChoice').selectedIndex = el('browserChoice').options.length > 1 ? 1 : 0
    el('url').value = p.url
    el('report').replaceChildren()
    el('layout').value = ['left', 'right'].includes(p.layout) ? '2' : p.layout || 'none'
    el('minutes').value = p.minutes || 60
    setGit(p.git)
    el('message').value = ''
    el('linkForm').hidden = true
    profiles(p.profiles, p.name)
    recent(p.recent)
    render(p.items, p.selected || ['run'])
    const editor = p.items.find((i) => i.group === 'IDEs' && checked().includes(i.id))?.id
    drawLayout(
      p.slots ||
        (p.layout === 'left'
          ? [editor, 'browser']
          : p.layout === 'right'
            ? ['browser', editor]
            : []),
    )
    tick()
    tab('launch')
    return p.git.label
  })
}
el('pick').onclick = () => el('newProject').showModal()
api.choose(() => {
  if (!document.querySelector('dialog[open]')) el('newProject').showModal()
})
el('browse').onclick = el('local').onclick = () => {
  el('newProject').close()
  openProject()
}
el('cancelNew').onclick = () => el('newProject').close()
for (const button of document.querySelectorAll('.cloneLink'))
  button.onclick = () => {
    el('newProject').close()
    el('cloneDialog').showModal()
  }
el('cancelClone').onclick = () => el('cloneDialog').close()
el('cloneForm').onsubmit = (e) => {
  e.preventDefault()
  el('cloneDialog').close()
  say('Choose a directory and confirm the clone.')
  openProject({ clone: el('source').value.trim() })
}
el('toggle').onclick = () => {
  const hidden = document.body.classList.toggle('collapsed')
  el('toggle').setAttribute('aria-expanded', String(!hidden))
}
for (const button of document.querySelectorAll('[data-section]'))
  button.onclick = () => tab(button.dataset.section)
for (const id of ['copyPath', 'reveal'])
  el(id).onclick = async () => {
    try {
      await call('directory', { dir: targetDir, copy: id === 'copyPath' })
      el(id).classList.add('copied')
      setTimeout(() => el(id).classList.remove('copied'), 1400)
    } catch {
      say('Directory unavailable.')
    }
  }
el('profiles').onchange = () => openProject({ dir: folder, name: el('profiles').value })
el('resume').onclick = () => openProject(resume)
el('choices').onchange = (e) => {
  if (e.target.type === 'checkbox' || e.target.id === 'layout') drawLayout(slots())
  update()
}
function startupChecks() {
  return [...el('checks').querySelectorAll('input')].map((field) => field.value)
}
function drawChecks(values) {
  const count = Math.min(
    8,
    el('command')
      .value.split(/\r?\n/)
      .filter((line) => line.trim()).length,
  )
  el('startup').hidden = count < 2
  el('checks').replaceChildren()
  for (let i = 0; i < count - 1; i++) {
    const label = document.createElement('label')
    label.className = 'row'
    label.textContent = 'After command ' + (i + 1) + ' · TCP port'
    const field = document.createElement('input')
    field.type = 'text'
    field.inputMode = 'numeric'
    field.maxLength = 5
    field.placeholder = 'No wait'
    field.value = values[i] || ''
    label.append(field)
    el('checks').append(label)
  }
  el('startup').open = values.some(Boolean)
}
el('command').oninput = () => {
  drawChecks(startupChecks())
  edited = true
}
el('url').oninput = () => {
  manualUrl = true
}
el('auto').onclick = () => {
  manualUrl = false
  el('url').value = autoUrl
}
function add(link) {
  perform(async () => {
    const items = await call('add', link)
    if (!items) return
    render(items, [...checked(), items.at(-1).id])
    drawLayout(slots())
    el('linkForm').hidden = true
    el('link').value = ''
  })
}
el('add').onclick = () => add(null)
el('showLink').onclick = () => {
  el('linkForm').hidden = !el('linkForm').hidden
  el('link').focus()
}
el('linkForm').onsubmit = (e) => {
  e.preventDefault()
  add(el('link').value)
}
el('newProfile').onclick = () => {
  el('name').value = ''
  el('naming').showModal()
}
el('dismiss').onclick = () => el('naming').close()
function save(name) {
  perform(async () => {
    const names = await call('save', { ...state(), name })
    profiles(names, name)
    return 'Profile saved.'
  })
}
el('create').onclick = () => {
  const name = el('name').value.trim()
  el('naming').close()
  if (!name || [...el('profiles').options].some((o) => o.value === name))
    return say('Choose a new, unique profile name.')
  save(name)
}
el('save').onclick = () => save(el('profiles').value)
el('start').onclick = () => perform(() => call('start', state()))
el('closeAll').onclick = () => perform(() => call('closeAll'))
for (const action of ['restart', 'stop', 'tile'])
  el(action).onclick = () => perform(() => call('control', action))
el('bind').onclick = () => perform(() => call('shortcut', el('keys').value))
function setGit(info) {
  el('branch').textContent = info.label
  const remote = el('remote')
  remote.replaceChildren(new Option('Enter a repository URL', ''))
  for (const option of info.options || []) {
    const short = option.url.replace('https://github.com/', '').replace(/\.git$/, '')
    remote.add(
      new Option(
        option.name + '  /  ' + short + (option.name === info.preferred ? ' (configured)' : ''),
        option.url,
      ),
    )
  }
  remote.value = info.origin || ''
  el('repo').value = remote.value
  el('gitHint').textContent = info.origin
    ? 'Check the destination before pushing.'
    : 'Choose a destination or enter an HTTPS URL.'
}
el('remote').onchange = () => {
  el('repo').value = el('remote').value
}
el('repo').oninput = () => {
  el('remote').value = ''
}
async function refresh() {
  setGit(await call('git'))
}
el('refresh').onclick = () => perform(refresh)
el('push').onclick = () =>
  perform(async () => {
    say('Checking Git status…')
    const text = await call('push', { url: el('repo').value, message: el('message').value })
    if (text.startsWith('Pushed')) await refresh()
    return text
  })
api.review((data) => {
  el('question').textContent = data.message
  const plan = data.preview
  el('detail').hidden = !!plan
  el('summary').replaceChildren()
  el('technical').hidden = !plan?.raw
  el('technical').open = false
  if (plan) {
    function row(label, value) {
      const term = document.createElement('strong')
      const text = document.createElement('div')
      term.textContent = label
      text.textContent = value
      el('summary').append(term, text)
    }
    row('Folder', plan.folder)
    for (const [name, command] of plan.actions) row(name, command)
    if (plan.browser) {
      row(plan.browser, plan.urls.join('\n') || 'Blank window')
      if (plan.auto) row('Port', 'Follow the local server if its port changes.')
      el('raw').textContent = plan.raw
    }
  } else el('detail').textContent = data.detail
  el('confirm').textContent = data.label
  el('review').showModal()
})
function answer(ok) {
  el('review').close()
  api.answer(ok)
}
el('confirm').onclick = () => answer(true)
el('cancel').onclick = () => answer(false)
el('review').oncancel = () => api.answer(false)
api.status(say)
api.resume((data) => {
  resume = data
  update()
})
api.restore(openProject)
function tick() {
  el('total').textContent = folder ? 'Session time: ' + duration(spent(folder)) : ''
  const seconds = session ? Math.floor((Date.now() - session.since) / 1000) : 0
  el('elapsed').textContent = [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
  el('bar').style.width =
    (session ? (seconds % (session.minutes * 60)) / (session.minutes * 0.6) : 0) + '%'
}
setInterval(tick, 1000)
api.session((data) => {
  session = data
  el('session').textContent = data ? projectTitle(data.dir) + ' · ' + data.name : 'Focus timer'
  el('timerLabel').textContent = data
    ? data.waiting
      ? 'Waiting for server…'
      : 'Break every ' + data.minutes + ' min'
    : 'Starts with your session'
  tick()
  update()
})
perform(async () => {
  const data = await call('list')
  resume = data.resume
  el('keys').value = data.keys
  for (const name of data.browsers) el('browserChoice').add(new Option(name, name))
  render(data.apps, [])
  aliases = data.aliases || {}
  totals = data.totals || {}
  pins = data.pins || []
  recent(data.recent)
  return 'Close to tray · ' + data.keys + ' to reopen'
})

function duration(ms) {
  const s = Math.floor(ms / 1000)
  return Math.floor(s / 3600) + 'h ' + (Math.floor(s / 60) % 60) + 'm ' + (s % 60) + 's'
}
function spent(dir) {
  return (
    (totals[dir] || 0) +
    (session?.dir === dir ? Math.max(0, Date.now() - Math.max(checkpointAt, session.since)) : 0)
  )
}
api.totals((data) => {
  totals = data.totals
  checkpointAt = data.at
  tick()
})
el('pin').onclick = () => {
  const dir = targetDir
  el('manage').close()
  perform(async () => {
    const result = await call('history', { dir, pin: !pins.includes(dir) })
    pins = result.pins
    recent(result.recent)
    return pins.includes(dir) ? 'Project pinned.' : 'Project unpinned.'
  })
}
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
    e.preventDefault()
    searchProjects()
  }
})
el('search').onkeydown = (e) => {
  if (e.key === 'Enter') {
    const first = el('matches').querySelector('button')
    if (first) {
      e.preventDefault()
      el('library').close()
      openProject({ dir: first.title })
    }
  }
}
function slots() {
  return [...el('positions').querySelectorAll('select')].map((s) => s.value)
}
function drawLayout(values) {
  const area = el('positions')
  area.replaceChildren()
  const count = Number(el('layout').value) || 0
  el('layoutHint').hidden = !count
  const active = checked()
  const available = appList.filter((i) => i.movable && active.includes(i.id))
  if (active.includes('browser') || appList.some((i) => i.url && active.includes(i.id)))
    available.push({ id: 'browser', name: 'Browser' })
  const top = count <= 2 ? count : Math.ceil(count / 2)
  for (let n = 0; n < count; n++) {
    const lower = n >= top
    const cols = lower ? count - top : top
    const col = n % top
    const label = document.createElement('label')
    const side =
      cols === 1
        ? ''
        : cols === 2
          ? ['left', 'right'][col]
          : cols === 3
            ? ['left', 'middle', 'right'][col]
            : 'column ' + (col + 1)
    label.textContent =
      count === 1 ? 'Full area' : (count === 2 ? '' : lower ? 'Bottom ' : 'Top ') + side
    label.className = 'cols' + cols
    const select = document.createElement('select')
    select.add(new Option('Empty', ''))
    for (const item of available) select.add(new Option(item.name, item.id))
    select.value = values[n] || ''
    if (select.selectedIndex < 0) select.selectedIndex = 0
    select.onchange = () => {
      for (const other of area.querySelectorAll('select'))
        if (other !== select && other.value === select.value) other.value = ''
    }
    label.append(select)
    area.append(label)
  }
}
function report(rows) {
  el('report').replaceChildren()
  if (!rows.length) el('report').textContent = 'No package.json or requirements.txt in this folder.'
  for (const row of rows) {
    const section = document.createElement('section')
    const title = document.createElement('h2')
    title.textContent =
      row.kind + ' / ' + row.missing.length + ' missing of ' + row.total + ' checked'
    const note = document.createElement('p')
    note.textContent = row.note
    section.append(title, note)
    if (row.missing.length) {
      const list = document.createElement('pre')
      list.textContent = row.missing.join('\n')
      section.append(list)
      if (row.args) {
        const button = document.createElement('button')
        button.textContent = 'Review install'
        button.onclick = () =>
          perform(async () => {
            say('Review the installation and wait for the package check.')
            report(await call('installDeps', row.kind))
            return 'Dependency report updated.'
          })
        section.append(button)
      }
    }
    el('report').append(section)
  }
}
el('check').onclick = () =>
  perform(async () => {
    report(await call('checkDeps'))
    return 'Dependency check complete.'
  })

let polling = false
async function refreshMonitor() {
  if (polling || pageName !== 'monitor' || !folder) return
  const dir = folder
  polling = true
  el('live').classList.add('scanning')
  try {
    const data = await call('monitor')
    if (folder !== dir) return
    el('live').textContent = data.inactive
      ? 'No active session for this project.'
      : 'Active session. Updated ' + new Date().toLocaleTimeString()
    el('stats').replaceChildren()
    el('historyLog').replaceChildren(
      ...data.history.map((entry) => {
        const line = document.createElement('p')
        line.textContent = [
          new Date(entry.at).toLocaleString(),
          entry.profile,
          entry.name,
          entry.reason,
        ].join(' · ')
        return line
      }),
    )
    if (!data.history.length)
      el('historyLog').textContent = 'No command failures recorded for this project.'
    const metrics = { 'Project type': kind, 'Total session time': duration(spent(dir)) }
    if (website) metrics['Local address'] = el('url').value || 'Detect on launch'
    if (!data.inactive)
      Object.assign(metrics, {
        'This session': duration(Date.now() - data.since),
        'Tracked terminals': data.terminal ? 'PID ' + data.terminal : 'Stopped',
        'Listening ports': data.ports === null ? 'Unavailable' : data.ports.join(', ') || 'None',
        'Tracked apps': data.apps.join(', ') || 'None',
        ...(website ? { Browser: data.waiting ? 'Waiting for server' : 'No pending launch' } : {}),
      })
    if (data.startup) metrics['Startup order'] = data.startup
    if (!data.inactive) {
      const usage = data.usage
      const format = (cpu, ram) =>
        cpu.toFixed(1) + '% CPU · ' + (ram / 1048576).toFixed(1) + ' MiB RAM'
      const live = usage?.filter((row) => row.count)
      metrics['Project resources'] = !usage
        ? 'Unavailable'
        : !live.length
          ? 'No running terminals'
          : format(
              live.reduce((sum, r) => sum + r.cpu, 0),
              live.reduce((sum, r) => sum + r.ram, 0),
            )
      for (const row of usage || [])
        metrics[row.name + ' · PID ' + row.pid] = row.count
          ? format(row.cpu, row.ram)
          : 'Exited or unavailable'
    }
    for (const [key, value] of Object.entries(metrics)) {
      const dt = document.createElement('dt'),
        dd = document.createElement('dd')
      dt.textContent = key
      dd.textContent = value
      el('stats').append(dt, dd)
    }
  } catch {
    el('live').textContent = 'Could not refresh monitor.'
  } finally {
    polling = false
    el('live').classList.remove('scanning')
  }
}
setInterval(() => {
  if (!document.hidden) refreshMonitor()
}, 10000)

let listener
function resetPort() {
  listener = null
  el('freePort').disabled = true
  el('listener').textContent = 'Check a local port before starting your commands.'
}
el('tcpPort').oninput = resetPort
el('checkPort').onclick = () =>
  perform(async () => {
    resetPort()
    const port = el('tcpPort').value
    const result = await call('inspectPort', port)
    if (port !== el('tcpPort').value) return
    listener = result
    el('listener').textContent = result.pid
      ? result.name +
        ' · PID ' +
        result.pid +
        (result.allowed ? '' : ' · Protected or unsupported process')
      : 'Port ' + result.port + ' is free.'
    el('freePort').disabled = !result.allowed
  })
el('freePort').onclick = () =>
  perform(async () => {
    const snapshot = listener
    resetPort()
    el('listener').textContent = await call('freePort', snapshot)
    await refreshMonitor()
  })
