const fs = require('node:fs')
const path = require('node:path')
const run = require('node:util').promisify(require('node:child_process').execFile)
const { locate } = require('./runtime')
const options = { windowsHide: true, timeout: 180000, maxBuffer: 2 ** 22 }
async function check(dir) {
  const reports = []
  const read = (file) => fs.promises.readFile(path.join(dir, file), 'utf8')
  const exists = (file) => fs.existsSync(path.join(dir, file))
  if (exists('package.json')) {
    const pkg = JSON.parse((await read('package.json')).replace(/^\uFEFF/, ''))
    const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    const missing = names.filter((n) => !exists(path.join('node_modules', n, 'package.json')))
    const npm = locate('npm')
    const bin = locate('node')
    const cli = npm && path.join(path.dirname(npm), 'node_modules/npm/bin/npm-cli.js')
    const supported = bin && cli && fs.existsSync(cli)
    const args = supported ? [cli, 'install', '--ignore-scripts', '--no-audit', '--no-fund'] : null
    reports.push({
      kind: 'Node.js',
      total: names.length,
      missing,
      bin,
      args,
      command: supported ? [bin, ...args].map((a) => '"' + a + '"').join(' ') : '',
      note: supported
        ? 'npm installs the manifest dependencies, including development packages. It may update package-lock.json. Install scripts are disabled.'
        : 'Node.js and npm are required to install.',
    })
  }
  if (exists('requirements.txt')) {
    const bin = ['.venv', 'venv']
      .map((v) => path.join(dir, v, 'Scripts', 'python.exe'))
      .find((f) => fs.existsSync(f))
    const lines = (await read('requirements.txt'))
      .split(/\r?\n/)
      .map((l) => l.split('#')[0].trim())
      .filter(Boolean)
    const names = lines.filter((l) =>
      /^[a-z0-9][\w.-]*(?:\s*(?:==|>=|<=|~=|>|<|!=)[\w.+-]+)?$/i.test(l),
    )
    const normalize = (s) => s.toLowerCase().replace(/[-_.]+/g, '-')
    const site = bin ? path.resolve(path.dirname(bin), '../Lib/site-packages') : ''
    const packages =
      site && fs.existsSync(site)
        ? fs
            .readdirSync(site)
            .filter((f) => f.endsWith('.dist-info'))
            .map((f) => normalize(f.split('-')[0]))
        : []
    const missing = bin
      ? names.filter((n) => !packages.includes(normalize(n.match(/^[\w.-]+/)[0])))
      : []
    const args = bin ? ['-I', '-m', 'pip', 'install', '--only-binary=:all:', ...missing] : null
    reports.push({
      kind: 'Python',
      total: bin ? names.length : 0,
      missing,
      args,
      bin,
      command: bin ? [bin, ...args].map((a) => '"' + a + '"').join(' ') : '',
      note: bin
        ? 'Only missing binary packages will be installed in the project environment. Skipped complex lines: ' +
          (lines.length - names.length) +
          '.'
        : 'No .venv or venv found. Python packages were not checked.',
    })
  }
  return reports
}
async function install(cwd, step) {
  try {
    await run(step.bin, step.args, { ...options, cwd })
  } catch {
    throw Error('Install failed. Check network access, package versions and project permissions.')
  }
}
module.exports = { check, install }
