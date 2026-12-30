// 仅暴露桌面端需要的少量能力，不把 Node 权限交给页面
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('studioDesktop', {
  isDesktop: true,
  exportPdf: (payload) => ipcRenderer.invoke('studio:export-pdf', payload || {}),
  printReady: (info) => ipcRenderer.send('studio:print-ready', info || {}),
  printFailed: (message) => ipcRenderer.send('studio:print-failed', { message: String(message || '排版失败') })
})
