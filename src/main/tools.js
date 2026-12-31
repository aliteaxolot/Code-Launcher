const path = require('node:path')
const fs = require('node:fs')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const env = process.env
const powershell = path.join(
  env.SystemRoot,
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
)

const catalog = [
  ['code', 'VS Code', 'IDEs', /^(visual studio code|vs code)$/i, 'Microsoft VS Code/Code.exe'],
  [
    'antigravity',
    'Antigravity',
    'IDEs',
    /^antigravity( ide)?$/i,
    'Antigravity IDE/Antigravity IDE.exe',
  ],
  ['kiro', 'Kiro', 'IDEs', /^kiro$/i, 'Kiro/Kiro.exe'],
  ['codex', 'Codex', 'AI agents', /^(openai )?codex$/i],
  ['claude', 'Claude', 'AI agents', /^claude( code)?$/i],
  ['chatgpt', 'ChatGPT', 'Chatbots', /^chatgpt$/i],
  ['youtube', 'YouTube', 'Extras', /^youtube$/i, null, 'https://www.youtube.com/'],
  ['spotify', 'Spotify', 'Extras', /^spotify( music)?$/i, null, 'https://open.spotify.com/'],
  ['discord', 'Discord', 'Extras', /^discord$/i, null, 'https://discord.com/app'],
]

function exists(file) {
  try {
    return fs.statSync(file, { throwIfNoEntry: false })?.isFile()
  } catch {
    return false
  }
}

function shortcuts(readLink) {
  const links = []
  function visit(dir, depth) {
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory() && depth) visit(file, depth - 1)
      if (!entry.isFile() || !/\.lnk$/i.test(file)) continue
      const name = path.basename(file, '.lnk')
      if (!catalog.some((row) => row[3].test(name))) continue
      try {
        const { target, args } = readLink(file)
        if (!args && /\.exe$/i.test(target) && exists(target)) links.push({ name, target })
      } catch {}
    }
  }
  for (const root of [env.APPDATA, env.ProgramData].filter(Boolean))
    visit(path.join(root, 'Microsoft/Windows/Start Menu/Programs'), 3)
  return links
}

async function discover(readLink) {
  const links = shortcuts(readLink)
  let installed = []
  try {
    // Read the Windows Start menu. No project code is loaded.
    const { stdout } = await promisify(execFile)(
      powershell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress',
      ],
      { windowsHide: true, timeout: 12000, cwd: env.SystemRoot },
    )
    installed = [JSON.parse(stdout)].flat()
  } catch {
    /* Use known installation folders if the Start menu is unavailable. */
  }
  const roots = [
    path.join(env.LOCALAPPDATA, 'Programs'),
    env.ProgramFiles,
    env['ProgramFiles(x86)'],
  ].filter(Boolean)
  const result = []
  for (const [id, name, group, pattern, relative, url] of catalog) {
    const entry = installed.find((item) => pattern.test(item?.Name))
    const candidates = relative ? roots.map((root) => path.join(root, relative)) : []
    if (id === 'antigravity') candidates.push(path.join(roots[0], 'antigravity', 'Antigravity.exe'))
    if (id === 'spotify') candidates.push(path.join(env.APPDATA, 'Spotify', 'Spotify.exe'))
    const file = candidates.find(exists) || links.find((link) => pattern.test(link.name))?.target
    const base = { id, name, group: id === 'claude' && (file || entry) ? 'Chatbots' : group }
    if (url) {
      result.push({ ...base, group: 'Browser tabs', url })
      continue
    }
    if (file) result.push({ ...base, file, editor: group === 'IDEs' })
    else if (entry && path.isAbsolute(entry.AppID) && exists(entry.AppID))
      result.push({ ...base, file: entry.AppID })
    else if (entry && /^[\w.! -]+$/.test(entry.AppID)) result.push({ ...base, appId: entry.AppID })
    else if (id === 'codex' || id === 'claude') {
      const dirs = [
        path.join(env.USERPROFILE, '.local', 'bin'),
        path.join(env.APPDATA, 'npm'),
        ...env.PATH.split(';'),
      ]
      const cli = dirs
        .filter((d) => /^[A-Z]:\\/i.test(d))
        .flatMap((d) => ['.exe', '.cmd'].map((ext) => path.join(d, id + ext)))
        .find(exists)
      if (cli) result.push({ ...base, name: name + ' CLI', group: 'AI agents', cli })
    }
  }
  return result
}

module.exports = { discover, powershell }

function browsers() {
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean)
  return [
    ['Edge', 'Microsoft/Edge/Application/msedge.exe'],
    ['Chrome', 'Google/Chrome/Application/chrome.exe'],
    ['Firefox', 'Mozilla Firefox/firefox.exe'],
    ['Brave', 'BraveSoftware/Brave-Browser/Application/brave.exe'],
    ['Vivaldi', 'Vivaldi/Application/vivaldi.exe'],
  ].flatMap(([name, relative]) => {
    const file = roots.map((root) => path.join(root, relative)).find(exists)
    return file ? [{ name, file }] : []
  })
}
module.exports.browsers = browsers
