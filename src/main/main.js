const { app, BrowserWindow, dialog, ipcMain, shell, screen, nativeTheme } = require('electron')
const fs = require('node:fs/promises')
const path = require('node:path')
const desktop = require('./desktop')
const store = require('./profiles')
const github = require('./github')
const { discover, browsers } = require('./tools')
const { action, describe, webAddress, openApp, terminal } = require('./launch')
const { tracked, closeTracked, projectTerminals, projectTerminal } = require('./session')
const { arrange, serverAddress, ports: listeningPorts } = require('./windows')
const { resources } = require('./resources')
const { startupPlan, runOrdered } = require('./startup')
const { inspectPort, freePort } = require('./services')
const { browserArgs } = require('./runtime')
const { randomUUID } = require('node:crypto')
const deps = require('./dependencies')

const base = app.getPath('userData')
const prefsFile = path.join(base, 'preferences.json')
const installed = browsers()
const clockFile = path.join(base, 'time.json')
let totals = {},
  lastTick = 0
function checkpoint() {
  if (!active) return
  const now = Date.now()
  totals[active.dir] = (totals[active.dir] || 0) + Math.max(0, now - lastTick)
  lastTick = now
  try {
    const disk = require('node:fs')
    disk.writeFileSync(clockFile + '.tmp', JSON.stringify(totals))
    disk.renameSync(clockFile + '.tmp', clockFile)
  } catch {
    send('status', 'Could not save project time.')
  }
  send('totals', { totals, at: now })
}
let win,
  prefs,
  tools = [],
  items = [],
  current,
  active,
  waiting,
  timer,
  locked = false
const show = () => {
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}
const send = (event, value) => {
  if (win && !win.isDestroyed()) win.webContents.send(event, value)
}
const notice = (title, body) => desktop.notify(title, body, show)
const choices = () =>
  items.map(({ id, name, group, url, custom, file }) => ({
    id,
    name,
    group,
    url,
    custom,
    movable: !!file,
  }))

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (win) show()
  })
  app.whenReady().then(async () => {
    nativeTheme.themeSource = 'dark'
    reports = await store.read(reportsFile, [])
    totals = await store.read(clockFile, {})
    setInterval(checkpoint, 30000).unref()
    app.on('before-quit', checkpoint)
    prefs = await store.read(prefsFile, { recent: [], keys: desktop.defaults })
    win = new BrowserWindow({
      width: 904,
      height: 702,
      minWidth: 620,
      minHeight: 520,
      autoHideMenuBar: true,
      icon: desktop.icon(),
      backgroundColor: '#090909',
      webPreferences: {
        preload: path.join(__dirname, '../ui/preload.js'),
        sandbox: true,
        contextIsolation: true,
      },
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    const error = desktop.setup(win, prefs.keys, show, () => requestClose(false))
    await win.loadFile(path.join(__dirname, '../ui/index.html'))
    if (error) notice('Shortcut unavailable', error)
  })
}

let review
ipcMain.on('review-answer', (_, answer) => {
  if (review) {
    review(answer === true)
    review = null
  }
})
async function ask(message, detail, label, long = false, preview = null) {
  show()
  if (win.isVisible()) {
    if (review) return false
    return new Promise((resolve) => {
      review = resolve
      send('review', { message, detail, label, preview })
    })
  }
  const result = await dialog.showMessageBox(win, {
    type: 'question',
    buttons: ['Cancel', label],
    message,
    detail,
    defaultId: 0,
    cancelId: 0,
  })
  return result.response === 1
}
function handle(channel, fn) {
  ipcMain.handle(channel, async (_, arg) => {
    if (locked) return { error: 'Finish the current action first.' }
    locked = true
    try {
      return await fn(arg)
    } catch (e) {
      const message = e.stderr || e.message
      return {
        error: message.includes('ENOENT')
          ? 'Folder or program missing. Check the path.'
          : message.slice(-500),
      }
    } finally {
      locked = false
    }
  })
}
handle('list', async () => {
  tools = await discover(shell.readShortcutLink)
  items = tools.slice()
  return { ...prefs, totals, apps: choices(), browsers: installed.map((b) => b.name) }
})
handle('shortcut', async (keys) => {
  const error = desktop.bind(keys, show)
  if (error) return { error }
  prefs.keys = keys
  await store.write(prefsFile, prefs)
  return 'Shortcut saved.'
})
handle('history', async ({ dir, name, remove, pin }) => {
  if (!prefs.recent.includes(dir)) throw Error('This project is no longer in Recent.')
  const aliases = { ...prefs.aliases }
  const next = { ...prefs, aliases }
  const pins = (prefs.pins || []).filter((d) => d !== dir)
  if (typeof pin === 'boolean') next.pins = pin ? [dir, ...pins] : pins
  else if (remove) {
    next.pins = pins
    next.recent = prefs.recent.filter((d) => d !== dir)
    delete aliases[dir]
    if (next.resume?.dir === dir) delete next.resume
  } else {
    if (!name.trim() || name.length > 60) throw Error('Choose a name between 1 and 60 characters.')
    aliases[dir] = name.trim()
  }
  await store.write(prefsFile, next)
  prefs = next
  return prefs
})
handle('directory', async ({ dir, copy }) => {
  if (!prefs.recent.includes(dir)) throw Error('Unknown project.')
  if (copy) {
    require('electron').clipboard.writeText(dir)
    return 'Copied'
  }
  if (!(await fs.stat(dir)).isDirectory()) throw Error('Folder missing.')
  const error = await shell.openPath(dir)
  if (error) throw Error(error)
  return 'Opened'
})
ipcMain.on('prompt-project', () =>
  desktop.notify(
    'Choose a project',
    'Select a project or add a new one.',
    () => {
      show()
      send('choose')
    },
    9000,
    'New project',
  ),
)
handle('inspectPort', (port) => inspectPort(port))
handle('freePort', (snapshot) => freePort(snapshot, ask))
const reportsFile = path.join(base, 'reports.json')
let reports = []
function report(session, name, reason) {
  const entry = {
    at: Date.now(),
    project: store.key(session.dir),
    profile: session.name,
    name,
    reason,
  }
  reports = [entry, ...reports].slice(0, 50)
  try {
    require('node:fs').writeFileSync(reportsFile, JSON.stringify(reports))
  } catch {
    send('status', 'Could not save crash report.')
  }
  notice('Project command failed', name + ' — ' + reason + '. See Project info → Monitor.')
}
ipcMain.handle('monitor', async () => {
  const target = current?.dir
  const history = reports.filter((r) => r.project === store.key(target || ''))
  if (!target || active?.dir !== target) return { inactive: true, history }
  const root = projectTerminals()
  const session = active
  const [usage, ports] = await Promise.all([
    resources(root).catch(() => null),
    listeningPorts(root).catch(() => null),
  ])
  if (session !== active) return { inactive: true, history }
  return {
    since: active?.since,
    usage,
    startup: session.progress,
    ports,
    history,
    terminal: root.map((t) => t.pid).join(', '),
    waiting: !!waiting,
    apps: [...tracked].filter((t) => t.child).map((t) => t.name),
  }
})
handle('pick', async ({ dir, name, clone } = {}) => {
  if (clone) {
    const url = github.repository(clone)
    const choice = await dialog.showOpenDialog(win, {
      title: 'Choose where to clone the repository',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (choice.canceled) return null
    const parent = choice.filePaths[0]
    dir = path.join(parent, path.basename(url, '.git'))
    if (require('node:fs').existsSync(dir))
      throw Error('Destination already exists. Choose another parent folder.')
    if (
      !(await ask(
        'Clone GitHub repository?',
        parent + '\n\ngit clone -- ' + url + ' "' + dir + '"',
        'Clone',
      ))
    )
      return null
    await github.clone(parent, url, dir)
    notice('Repository cloned', path.basename(dir))
  }
  if (!dir) {
    const choice = await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
    if (choice.canceled) return null
    dir = choice.filePaths[0]
  } else if (!clone && !prefs.recent.includes(dir)) throw Error('Choose the folder again.')
  const data = await store.load(base, dir, name)
  const p = data.current
  current = { ...data, dir }
  items = tools.concat(p.custom || [])
  prefs.recent = [dir, ...prefs.recent.filter((d) => d !== dir)]
  await store.write(prefsFile, prefs)
  const git = await github.status(dir).catch(() => ({ label: 'Git status unavailable' }))
  return {
    ...p,
    folder: dir,
    items: choices(),
    recent: prefs.recent,
    profiles: data.profiles.map((x) => x.name),
    website: !!data.project.website,
    hint: data.project.hint,
    autoUrl: data.project.url || '',
    command: data.command,
    edited: data.edited,
    url: p.manualUrl ? p.url : data.project.url || p.url || '',
    type: data.project.type,
    git: { label: git.label, origin: git.origin, options: git.options, preferred: git.preferred },
  }
})
handle('add', async (link) => {
  if (!current) return
  const item = { id: randomUUID(), group: 'Extras', custom: true }
  if (link === null) {
    const choice = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [{ name: 'Program', extensions: ['exe'] }],
    })
    if (choice.canceled) return
    item.file = choice.filePaths[0]
    item.name = path.basename(item.file)
  } else item.name = item.url = webAddress(link)
  items.push(item)
  return choices()
})
async function save(state) {
  const name = state.name.trim()
  if (!name || name.length > 40) throw Error('Enter a profile name, up to 40 characters.')
  const p = {
    name,
    selected: state.selected,
    browser: state.browser,
    url: state.url,
    manualUrl: state.manualUrl,
    layout: state.layout,
    slots: state.slots,
    minutes: state.minutes,
    checks: state.checks,
    override: state.edited ? state.command : undefined,
    custom: items.filter((t) => t.custom),
  }
  const profiles = current.profiles.filter((x) => x.name !== name).concat(p)
  await store.write(current.file, { active: name, profiles })
  current.profiles = profiles
  return profiles.map((x) => x.name)
}
handle('save', save)
handle('checkDeps', () => deps.check(current.dir))
handle('installDeps', async (kind) => {
  const dir = current.dir
  const report = await deps.check(dir)
  const step = report.find((x) => x.kind === kind)
  if (!step?.args || !step.missing.length) throw Error('No supported packages to install.')
  if (
    !(await ask(
      'Install project dependencies?',
      dir + '\n\n' + step.command + '\n\n' + step.note + '\n\nMissing: ' + step.missing.join(', '),
      'Install',
    ))
  )
    return report
  await deps.install(dir, step)
  return deps.check(dir)
})
handle('git', async () => {
  const info = await github.status(current.dir)
  return {
    label: info.label,
    origin: info.origin,
    options: info.options,
    preferred: info.preferred,
  }
})
handle('push', async ({ url, message }) => {
  const result = await github.push(current.dir, url, message, ask).catch((error) => {
    notice('GitHub', 'Push did not finish. Check the launcher for details.')
    throw error
  })
  notice('GitHub', result)
  return result
})

function sync() {
  send(
    'session',
    active
      ? {
          since: active.since,
          dir: active.dir,
          name: active.name,
          minutes: active.minutes,
          running: !!projectTerminal() || !!active.starting,
          waiting: !!waiting,
          canRestart: !!active.command,
        }
      : null,
  )
}
async function requestClose(breakTime) {
  if (locked || !active) return
  locked = true
  try {
    await closeSession(breakTime)
  } catch (e) {
    notice('Close session', e.message)
  } finally {
    locked = false
  }
}
async function closeSession(breakTime = false) {
  if (!active) return true
  const last = active
  const ok = await ask(
    breakTime ? 'Take a break and close the session?' : 'Close the current session?',
    last.dir +
      '\n' +
      [...tracked].map((t) => t.name).join(', ') +
      '\n\nSave your work first. Terminals and their child processes will stop immediately. Shared apps and external tabs may stay open. Your profile is saved.',
    'Close all',
  )
  if (!ok) return false
  last.closing = true
  await cancelStartup(last)
  waiting?.abort()
  waiting = null
  const skipped = await closeTracked()
  if (skipped.length) throw Error('Close manually: ' + skipped.join(', '))
  clearInterval(timer)
  checkpoint()
  active = null
  prefs.resume = prefs.recent.includes(last.dir) ? { dir: last.dir, name: last.name } : null
  await store.write(prefsFile, prefs)
  send('resume', prefs.resume)
  sync()
  if (!prefs.resume) {
    notice('Session closed', 'The session has ended.')
    return true
  }
  desktop.notify('Session closed', 'Click to review and resume ' + last.name + '.', () => {
    show()
    send('restore', prefs.resume)
  })
  return true
}
handle('closeAll', async () => ((await closeSession()) ? 'Session closed.' : 'Cancelled.'))
function focus(session) {
  clearInterval(timer)
  timer = setInterval(() => {
    if (active === session)
      desktop.notify(
        'Time for a break',
        Math.floor((Date.now() - session.since) / 60000) +
          ' minutes in this session. Click to review and close all.',
        () => {
          if (active === session) requestClose(true)
        },
        30000,
      )
  }, session.minutes * 60000)
}
function tile(session) {
  if (session.layout === 'none') return
  setTimeout(async () => {
    if (active !== session) return
    const area = screen.dipToScreenRect(win, screen.getPrimaryDisplay().workArea)
    const msg = await arrange(session.layout, area, session.slots).catch(
      () => 'Could not arrange these windows.',
    )
    if (msg) send('status', msg)
  }, 2400)
}
async function launchBrowser(session) {
  if (!session.browserTask) return tile(session)
  const controller = (waiting = new AbortController())
  sync()
  try {
    let target
    if (session.local) {
      send('status', 'Waiting for the local server...')
      target = await serverAddress(
        session.local,
        projectTerminals(),
        controller.signal,
        session.auto,
      )
      if (!target && !controller.signal.aborted && !session.links.length)
        throw Error('Server unavailable. Check the terminal and port.')
    }
    if (controller.signal.aborted || session !== active) return
    const task = session.browserTask
    await fs.mkdir(task.profile, { recursive: true })
    if (controller.signal.aborted) return
    const tabs = [...new Set([target, ...session.links].filter(Boolean))]
    const child = await openApp({ ...task, args: browserArgs(task.name, task.profile, tabs) })
    session.window = child
    child.once('exit', () => {
      if (active !== session || session.closing || session.window !== child) return
      session.window = null
      desktop.notify(
        'Browser closed',
        'Reopen the saved tabs for ' + path.basename(session.dir) + '?',
        () => {
          if (active === session && !locked && !waiting && !session.window) launchBrowser(session)
        },
        20000,
        'Reopen',
      )
    })
    send(
      'status',
      session.local && !target
        ? 'Other tabs opened. Check the local server.'
        : task.name + ' opened with ' + (tabs.length || 1) + ' tab(s).',
    )
    tile(session)
  } catch (e) {
    if (!controller.signal.aborted) send('status', e.message)
  } finally {
    if (waiting === controller) waiting = null
    sync()
  }
}

function taskLabel(task) {
  return task.name + (task.port ? ' · wait for TCP ' + task.port : '')
}
async function cancelStartup(session) {
  session.controller?.abort()
  await session.starting
  session.progress = ''
}
function beginStartup(session) {
  const controller = (session.controller = new AbortController())
  let currentTask
  function progress(task, message) {
    currentTask = task
    session.progress = message
    send('status', message)
    sync()
  }
  async function start(task) {
    const result = await terminal(task.command, session.dir, task.name, (reason) => {
      report(session, task.name, reason)
      if (session.starting && task.port && !controller.signal.aborted) {
        controller.abort()
        progress(task, task.name + ' failed. Startup halted.')
      }
    })
    if (result.startsWith('Could not')) throw Error(result)
    const root = projectTerminals().find((t) => t.name === task.name)
    if (!root) throw Error('Terminal unavailable')
    return root
  }
  session.starting = runOrdered(session.plan, controller.signal, start, progress)
    .then(() => {
      if (controller.signal.aborted) return
      session.progress = 'All commands launched.'
      send('status', session.progress)
      if (!session.window) launchBrowser(session)
    })
    .catch((error) => {
      if (controller.signal.aborted) return
      const reason = error.message.startsWith('Timed out')
        ? error.message
        : 'Could not launch or verify service'
      session.progress = currentTask.name + ': ' + reason + '. Startup halted.'
      send('status', session.progress)
      report(session, currentTask.name, reason)
    })
    .finally(() => {
      session.starting = null
      sync()
    })
  sync()
}
handle('start', async (state) => {
  const dir = current.dir
  if (!state.name.trim()) throw Error('Select a profile first.')
  const tasks = []
  const selected = state.selected.filter((id) => id !== 'browser' || current.project.website)
  const command = selected.includes('run') ? state.command.trim() : ''
  if (selected.includes('run')) {
    tasks.push(...startupPlan(command, state.checks))
  }
  let local, browserTask
  const auto = !!command && !state.manualUrl
  const chosen = items.filter((i) => selected.includes(i.id))
  const links = [...new Set(chosen.filter((i) => i.url).map((i) => webAddress(i.url)))]
  if (selected.includes('browser') || links.length) {
    const browser = installed.find((b) => b.name === state.browser)
    if (!browser) throw Error('Choose a browser.')
    if (selected.includes('browser'))
      try {
        local = state.url.trim()
          ? webAddress(state.url, true)
          : auto
            ? 'http://localhost:3000/'
            : ''
      } catch {
        throw Error('Use a local URL such as http://localhost:3000.')
      }
    const profile = path.join(base, 'Browsers', store.key(dir), browser.name)
    browserTask = {
      ...browser,
      profile,
      role: 'browser',
      id: 'browser',
      args: browserArgs(browser.name, profile, [local, ...links]),
    }
  }
  for (const item of chosen.filter((i) => !i.url))
    tasks.push({ name: item.name, id: item.id, ...action(item, dir) })
  if (!tasks.length && !browserTask) throw Error('Choose something to start.')
  const lines = tasks.map((t) => taskLabel(t) + ': ' + describe(t))
  if (browserTask)
    lines.push(
      browserTask.name +
        ' tabs:\n' +
        [local, ...links].filter(Boolean).join('\n') +
        '\n\n' +
        describe(browserTask) +
        (auto && local ? '\nUse the detected server port if it changes.' : ''),
    )
  const preview = {
    folder: dir,
    actions: tasks.map((t) => [taskLabel(t), describe(t)]),
    browser: browserTask?.name,
    urls: [...new Set([local, ...links].filter(Boolean))],
    raw: browserTask ? describe(browserTask) : '',
    auto: auto && !!local,
  }
  if (
    !(await ask(
      'Start ' + path.basename(dir) + '?',
      [dir, ...lines].join('\n\n'),
      'Start',
      false,
      preview,
    ))
  )
    return 'Cancelled.'
  if (active && !(await closeSession())) return 'Kept the current session.'
  await save(state)
  const session = (active = {
    dir,
    command,
    plan: tasks.filter((t) => t.project),
    links,
    browserTask,
    local,
    auto,
    since: Date.now(),
    name: state.name,
    layout: state.layout,
    slots: state.slots,
    minutes: Math.min(180, Math.max(1, Number(state.minutes) || 60)),
  })
  lastTick = session.since
  const failures = []
  const ordered = session.plan.some((t) => t.port)
  for (const task of tasks) {
    if (ordered && task.project) continue
    try {
      if (task.command) {
        const result = await terminal(
          task.command,
          dir,
          task.name,
          task.project ? (reason) => report(session, task.name, reason) : null,
        )
        if (result.startsWith('Could not')) {
          failures.push(result)
          if (task.project) report(session, task.name, result)
        }
      } else if (task.url) await shell.openExternal(task.url)
      else await openApp(task)
    } catch {
      failures.push('Could not open ' + task.name)
    }
  }
  focus(session)
  sync()
  if (ordered) beginStartup(session)
  else if (!command || projectTerminal() || links.length) launchBrowser(session)
  notice('Code Launcher', failures.join(' ') || 'Session started: ' + state.name)
  return failures.join(' ') || 'Session started.'
})
handle('control', async (mode) => {
  if (!active) return 'No active session.'
  if (mode === 'tile') {
    if (active.layout === 'none') return 'Choose a layout before starting.'
    tile(active)
    return 'Arranging windows...'
  }
  const restart = mode === 'restart'
  if (!active.command) return 'This session has no project command.'
  if (
    !(await ask(
      restart ? 'Restart project?' : 'Stop project?',
      active.dir +
        '\n\nStop all project terminals and their child processes. Other apps stay open.' +
        (restart
          ? '\n\n' + active.plan.map((t) => taskLabel(t) + ': ' + t.command).join('\n')
          : ''),
      restart ? 'Restart' : 'Stop',
    ))
  )
    return 'Cancelled.'
  waiting?.abort()
  waiting = null
  await cancelStartup(active)
  if ((await closeTracked(true)).length) throw Error('Could not stop the project.')
  if (restart) {
    const session = active
    const failures = []
    if (session.plan.some((t) => t.port)) {
      beginStartup(session)
      return 'Starting commands in order...'
    }
    for (const task of session.plan) {
      const result = await terminal(task.command, session.dir, task.name, (reason) =>
        report(session, task.name, reason),
      )
      if (result.startsWith('Could not')) {
        failures.push(result)
        report(session, task.name, result)
      }
    }
    if (failures.length) {
      sync()
      return failures.join(' ')
    }
    if (active.browserTask && ![...tracked].some((t) => t.role === 'browser')) launchBrowser(active)
  }
  sync()
  const text = restart ? 'Project restarted.' : 'Project stopped.'
  notice('Code Launcher', text)
  return text
})
