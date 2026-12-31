const { contextBridge, ipcRenderer } = require('electron')
const api = { promptProject: () => ipcRenderer.send('prompt-project') }
for (const key of [
  'monitor',
  'inspectPort',
  'freePort',
  'directory',
  'checkDeps',
  'installDeps',
  'history',
  'list',
  'pick',
  'add',
  'start',
  'control',
  'closeAll',
  'save',
  'git',
  'push',
  'shortcut',
])
  api[key] = (arg) => ipcRenderer.invoke(key, arg)
for (const event of ['choose', 'totals', 'review', 'session', 'status', 'resume', 'restore'])
  api[event] = (callback) => ipcRenderer.on(event, (_, data) => callback(data))
api.answer = (value) => ipcRenderer.send('review-answer', value)
contextBridge.exposeInMainWorld('launcher', api)
