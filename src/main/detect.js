const fs = require('node:fs/promises')
const path = require('node:path')

const { available } = require('./runtime')
const frameworks = [
  [/\bnext (dev|start)\b/, 'Next.js', 3000],
  [/\bvite\b/, 'Vite', 5173],
  [/react-scripts start/, 'React', 3000],
  [/\bastro (dev|preview)/, 'Astro', 4321],
  [/\bnuxt\b/, 'Nuxt', 3000],
  [/\bng serve/, 'Angular', 4200],
  [/\b(http-server|webpack serve|vue-cli-service serve)\b/, 'Web server', 8080],
]

const locks = [
  ['npm', 'package-lock.json'],
  ['pnpm', 'pnpm-lock.yaml'],
  ['yarn', 'yarn.lock'],
  ['bun', 'bun.lock'],
  ['bun', 'bun.lockb'],
]

function chooseManager(preferred, has, installed) {
  const choices = [
    preferred,
    ...locks.filter(([, f]) => has(f)).map(([m]) => m),
    'npm',
    'pnpm',
    'yarn',
    'bun',
  ]

  return choices.find((m) => ['npm', 'pnpm', 'yarn', 'bun'].includes(m) && installed(m))
}
async function describeNodeProject(folder, files, manifest, script) {
  const has = (name) => files.includes(name)
  let port = script.match(/(?:--port[ =]|-p |PORT=)(\d+)/)?.[1]
  const config = files.find((file) => /^vite\.config\.[cm]?[jt]s$/i.test(file))
  if (!port && config) {
    const text = await fs.readFile(path.join(folder, config), 'utf8').catch(() => '')
    port = text.match(/\bserver\s*:\s*\{[^}]*?\bport\s*:\s*(\d+)/)?.[1]
  }
  port ||= /\bvite\b/.test(script) ? 5173 : /next|react-scripts/.test(script) ? 3000 : null
  const deps = { ...manifest.dependencies, ...manifest.devDependencies }
  const desktop =
    /\b(electron|electron-vite|tauri)\b/i.test(script) || deps.electron || deps['@tauri-apps/api']

  const framework = frameworks.find(([pattern]) => pattern.test(script))
  const entry = script.match(/(?:node|tsx|nodemon)\s+(?:\.\/)?([\w.-]+\.[cm]?[jt]s)\b/)?.[1]
  const source =
    entry && has(entry) ? await fs.readFile(path.join(folder, entry), 'utf8').catch(() => '') : ''
  const server =
    /\b(?:express|fastify|createServer|koa)\b/i.test(source) && /\.listen\s*\(/.test(source)
  const website = !desktop && !!(framework || server)
  port ||= framework?.[2] || source.match(/\.listen\s*\(\s*(\d+)/)?.[1]
  const type = desktop
    ? 'Desktop app'
    : website
      ? 'Website / ' + (framework?.[1] || 'Node.js server')
      : 'Node.js project'

  return { type, website, url: website && port ? 'http://localhost:' + port : '' }
}

async function detect(folder, installed = available) {
  const files = (await fs.readdir(folder, { withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
  const has = (name) => files.includes(name)
  const manual = { type: 'Enter the command you normally use for this project.', command: '' }

  if (has('package.json')) {
    if (has('requirements.txt')) return manual
    let scripts, preferred, manifest
    try {
      const data = await fs.readFile(path.join(folder, 'package.json'), 'utf8')
      manifest = JSON.parse(data.replace(/^\uFEFF/, ''))
      scripts = manifest.scripts
      preferred = manifest.packageManager?.split('@')[0]
    } catch {
      return { type: 'Could not read package.json. Enter a command below.', command: '' }
    }
    for (const name of ['dev', 'start', 'serve']) {
      if (typeof scripts?.[name] === 'string' && scripts[name].trim()) {
        const project = await describeNodeProject(folder, files, manifest, scripts[name])
        const manager = chooseManager(preferred, has, installed)
        if (!manager)
          return {
            ...project,
            command: '',
            hint: 'No package manager found. Check Node.js and PATH.',
          }
        const bin = manager === 'npm' ? 'npm.cmd' : manager
        const command = bin + (manager === 'npm' && name === 'start' ? ' start' : ' run ' + name)
        return { ...project, command }
      }
    }
    return manual
  }
  if (has('manage.py') && has('requirements.txt'))
    return {
      type: 'Website / Django',
      website: true,
      url: 'http://127.0.0.1:8000',
      command: 'python manage.py runserver',
    }
  if (has('requirements.txt') || has('main.py') || has('app.py')) {
    const entries = ['main.py', 'app.py'].filter(has)
    if (entries.length === 1) {
      const source = await fs.readFile(path.join(folder, entries[0]), 'utf8').catch(() => '')
      if (/\bFlask\s*\(/.test(source) && /\.run\(/.test(source)) {
        const port = source.match(/\bport\s*=\s*(\d+)/)?.[1] || 5000
        return {
          type: 'Website / Flask',
          website: true,
          url: 'http://127.0.0.1:' + port,
          command: 'python ' + entries[0],
        }
      }
    }
    return entries.length === 1
      ? { type: 'Python project', command: 'python ' + entries[0] }
      : manual
  }
  if (has('index.html')) {
    return {
      type: 'Static website',
      website: true,
      url: 'http://127.0.0.1:8000',
      command: 'python -m http.server 8000 --bind 127.0.0.1',
    }
  }
  const apps = files.filter((name) => /\.exe$/i.test(name))
  if (apps.length !== 1 || /[\r\n‘’‚‛]/.test(apps[0])) return manual
  return { type: 'Windows app', command: "& '.\\" + apps[0].replaceAll("'", "''") + "'" }
}

module.exports = detect
