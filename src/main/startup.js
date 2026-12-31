const { setTimeout: delay } = require('node:timers/promises')
const { projectTasks, portNumber } = require('./services')
const { ports } = require('./windows')

function startupPlan(command, checks = []) {
  const tasks = projectTasks(command)
  return tasks.map((task, index) => {
    const value = checks[index]
    if (index === tasks.length - 1 || !value) return task
    return { ...task, port: portNumber(value) }
  })
}
async function waitForPort(root, port, signal, probe = ports, timeout = 60000) {
  const deadline = Date.now() + timeout
  while (!signal.aborted && Date.now() < deadline) {
    const found = await probe(root)
    if (signal.aborted) return false
    if (found.includes(port)) return true
    await delay(900, undefined, { signal }).catch(() => {})
  }
  return false
}
async function runOrdered(tasks, signal, start, progress, wait = waitForPort) {
  for (const task of tasks) {
    if (signal.aborted) return
    progress(task, 'Starting ' + task.name)
    const root = await start(task)
    if (signal.aborted) return
    if (task.port) {
      progress(task, 'Waiting for ' + task.name + ' on TCP ' + task.port)
      const ready = await wait(root, task.port, signal)
      if (!ready && !signal.aborted) throw Error('Timed out waiting for TCP ' + task.port)
    }
  }
}
module.exports = { startupPlan, waitForPort, runOrdered }
