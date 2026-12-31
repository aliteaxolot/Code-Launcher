const {
  app,
  Tray,
  Menu,
  nativeImage,
  globalShortcut,
  BrowserWindow,
  screen,
  ipcMain,
} = require('electron')
let tray, toast, accelerator
const defaults = 'Ctrl+Alt+L'
function icon() {
  const buf = Buffer.alloc(40 * 40 * 4)
  for (let y = 0; y < 40; y++)
    for (let x = 0; x < 40; x++) {
      if (Math.hypot(Math.max(0, Math.abs(x - 20) - 9), Math.max(0, Math.abs(y - 20) - 9)) > 11)
        continue
      const bracket = Math.abs(Math.abs(y - 20) - (x - 7)) < 3 && x < 19
      const arrow = x >= 22 && x <= 34 && Math.abs(y - 20) <= (34 - x) * 0.85
      buf.writeUInt32LE(bracket ? 0xff080808 : arrow ? 0xff080808 : 0xfffafafa, (y * 40 + x) * 4)
    }
  return nativeImage.createFromBitmap(buf, { width: 40, height: 40 })
}
function bind(keys, show) {
  const parts = keys.split('+').map((s) => s.trim())
  const key = parts.pop()
  if (
    parts.length < 1 ||
    parts.length > 4 ||
    !/^(?:[a-z0-9]|F[1-9]|F1[0-2])$/i.test(key) ||
    parts.some((p) => !['Ctrl', 'Alt', 'Shift', 'Super'].includes(p)) ||
    new Set(parts).size !== parts.length
  )
    return 'Use 2 to 5 keys, for example Ctrl+Alt+L.'
  const next = [...parts, key.toUpperCase()].join('+')
  if (next === accelerator) return ''
  if (!globalShortcut.register(next, show)) return 'Shortcut in use. Try a different combination.'
  if (accelerator) globalShortcut.unregister(accelerator)
  accelerator = next
  return ''
}
function setup(win, keys, show, stop) {
  tray = new Tray(icon())
  tray.setToolTip('Code Launcher')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open launcher', click: show },
      { label: 'Close session...', click: stop },
      { type: 'separator' },
      { label: 'Quit launcher', click: () => app.quit() },
    ]),
  )
  tray.on('click', show)
  let quit = false
  app.on('before-quit', () => {
    quit = true
    globalShortcut.unregisterAll()
  })
  win.on('close', (event) => {
    if (!quit) {
      event.preventDefault()
      win.hide()
    }
  })
  return bind(keys, show)
}
function notify(title, body, click, timeout = 9000, action = 'Open') {
  if (toast && !toast.isDestroyed()) toast.destroy()
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const width = 360
  let height = 96
  const right = area.x + area.width - width - 4
  let bottom = area.y + area.height - height
  const popup = (toast = new BrowserWindow({
    width,
    height,
    frame: false,
    show: false,
    skipTaskbar: true,
    resizable: false,
    alwaysOnTop: true,
    backgroundColor: '#101010',
    x: right,
    y: bottom,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      preload: require('node:path').join(__dirname, '../ui/toast.js'),
    },
  }))
  let drag, animation
  function slide(dx, dy, dismiss) {
    const start = Date.now()
    const horizontal = dx / width >= dy / height
    clearInterval(animation)
    animation = setInterval(() => {
      const t = Math.min(1, (Date.now() - start) / 160)
      const k = 1 - (1 - t) ** 3
      const x = dx * (1 - k) + (dismiss && horizontal ? width + 22 : 0) * k
      const y = dy * (1 - k) + (dismiss && !horizontal ? height + 20 : 0) * k
      popup.setPosition(Math.round(right + x), Math.round(bottom + y))
      popup.setOpacity(dismiss ? 1 - k : 1)
      if (t === 1) {
        clearInterval(animation)
        if (dismiss) popup.destroy()
      }
    }, 12)
  }
  function receive(event, kind, size) {
    if (event.sender !== popup.webContents) return
    if (kind === 'ready') {
      height = Math.min(160, Math.max(85, Math.ceil(size)))
      bottom = area.y + area.height - height
      popup.setBounds({ x: right, y: bottom, width, height })
      popup.showInactive()
      return
    }
    const point = screen.getCursorScreenPoint()
    if (kind === 'hold') {
      clearInterval(animation)
      popup.setOpacity(1)
      drag = { point, x: 0, y: 0 }
    }
    if (kind === 'move' && drag) {
      const dx = Math.max(0, point.x - drag.point.x)
      const dy = Math.max(0, point.y - drag.point.y)
      drag.x = dx >= dy ? dx : 0
      drag.y = dy > dx ? dy : 0
      popup.setPosition(right + drag.x, bottom + drag.y)
    }
    if (kind === 'drop' && drag) {
      slide(drag.x, drag.y, drag.x >= 48 || drag.y >= 30)
      drag = null
    }
    if (kind === 'act' || kind === 'dismiss') {
      popup.destroy()
      if (kind === 'act') click()
    }
  }
  ipcMain.on('toast', receive)
  popup.on('closed', () => {
    clearInterval(animation)
    ipcMain.off('toast', receive)
  })
  popup.webContents.once('did-finish-load', () => {
    popup.webContents.send('content', { title, body, action })
  })
  popup.loadFile(require('node:path').join(__dirname, '../ui/toast.html'))
}
module.exports = { setup, bind, notify, defaults, icon }
