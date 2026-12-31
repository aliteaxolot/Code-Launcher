const { ipcRenderer } = require('electron')
window.addEventListener('DOMContentLoaded', () => {
  const get = (q) => document.querySelector(q)
  const send = (kind) => ipcRenderer.send('toast', kind)
  ipcRenderer.on('content', (_, data) => {
    get('h1').textContent = data.title
    get('p').textContent = data.body
    get('#act').textContent = data.action
    ipcRenderer.send('toast', 'ready', document.body.offsetHeight)
  })
  get('#act').onclick = () => send('act')
  get('#dismiss').onclick = () => send('dismiss')
  const handle = document.body
  handle.onpointerdown = (e) => {
    if (e.button || e.target.closest('button')) return
    handle.setPointerCapture(e.pointerId)
    send('hold')
  }
  handle.onpointermove = (e) => {
    if (handle.hasPointerCapture(e.pointerId)) send('move')
  }
  handle.onlostpointercapture = () => send('drop')
})
