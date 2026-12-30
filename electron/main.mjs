// Electron 主进程：启动本地 Node 服务，用独立窗口加载题解工坊
// 桌面端只做“壳 + 数据目录 + PDF 导出 + 外链转发”，业务接口仍由 server/index.mjs 提供
import { app, BrowserWindow, Menu, dialog, ipcMain, shell, Tray, nativeImage } from 'electron'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const APP_NAME = '题解工坊'
const APP_ID = 'com.xdfoj.solutionstudio'
const PROJECT_ROOT = path.resolve(__dirname, '..')
const IS_PACKAGED = app.isPackaged
const APP_ROOT = IS_PACKAGED ? path.join(process.resourcesPath, 'app') : PROJECT_ROOT
const SEED_ROOT = IS_PACKAGED ? path.join(process.resourcesPath, 'seed', 'studio') : path.join(PROJECT_ROOT, 'server', 'data', 'studio')
const SERVER_ENTRY = path.join(APP_ROOT, 'server', 'index.mjs')
const PRELOAD_PATH = path.join(__dirname, 'preload.cjs')
const ICON_PATH = path.join(__dirname, 'icon.ico')

// 数据目录固定为 %APPDATA%\题解工坊，与浏览器版本、便携版互不影响
const DATA_BASE = process.env.STUDIO_ELECTRON_DATA_DIR
  ? path.resolve(process.env.STUDIO_ELECTRON_DATA_DIR)
  : path.join(app.getPath('appData'), APP_NAME)
const DATA_DIR = path.join(DATA_BASE, 'data')
const LOG_DIR = path.join(DATA_BASE, 'logs')

app.setName(APP_NAME)
fs.mkdirSync(DATA_BASE, { recursive: true })
app.setPath('userData', DATA_BASE)
if (process.platform === 'win32') app.setAppUserModelId(APP_ID)

let mainWindow = null
let serverProc = null
let serverPort = 0
let serverBaseUrl = ''
let serverRecentLog = ''
let serverLogFile = ''
let serverStartupPhase = true
let appQuitting = false
let exportInFlight = null
let tray = null
let trayTipShown = false

function logLine(text) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true })
    fs.appendFileSync(serverLogFile || path.join(LOG_DIR, 'server.log'), text)
  } catch { /* 日志写失败不影响启动 */ }
}

function sanitizeFileName(input) {
  const clean = String(input || '题解讲义')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 80)
  return clean || '题解讲义'
}

function ensureSeedData() {
  const studioDir = path.join(DATA_DIR, 'studio')
  const marker = path.join(studioDir, 'problems.json')
  if (fs.existsSync(marker)) return
  if (!fs.existsSync(SEED_ROOT)) throw new Error('安装包缺少共享题解数据，请重新安装题解工坊')
  fs.mkdirSync(path.join(studioDir, 'assets'), { recursive: true })
  for (const name of ['problems.json', 'solutions.json', 'assets.json', 'catalog.json']) {
    const src = path.join(SEED_ROOT, name)
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(studioDir, name))
  }
  fs.writeFileSync(path.join(studioDir, 'presets.json'), '[]', 'utf8')
  const seedAssets = path.join(SEED_ROOT, 'assets')
  if (fs.existsSync(seedAssets)) {
    fs.cpSync(seedAssets, path.join(studioDir, 'assets'), { recursive: true })
  }
}

function canListen(port) {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once('error', () => resolve(false))
    probe.once('listening', () => probe.close(() => resolve(true)))
    probe.listen(port, '127.0.0.1')
  })
}

async function pickPort() {
  if (await canListen(3789)) return 3789
  return await new Promise((resolve, reject) => {
    const probe = net.createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const port = probe.address().port
      probe.close(() => resolve(port))
    })
  })
}

function getHealth(port, timeout = 800) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { body += chunk })
      res.on('end', () => {
        if (res.statusCode !== 200) return resolve(null)
        try {
          const data = JSON.parse(body)
          resolve(data && data.ok ? data : null)
        } catch {
          resolve(null)
        }
      })
    })
    req.on('timeout', () => req.destroy())
    req.on('error', () => resolve(null))
  })
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function startServer() {
  if (!fs.existsSync(SERVER_ENTRY)) throw new Error('缺少服务端文件，请重新安装题解工坊')
  await fsp.mkdir(LOG_DIR, { recursive: true })
  serverLogFile = path.join(LOG_DIR, 'server.log')
  try { fs.writeFileSync(serverLogFile, `\n[${new Date().toISOString()}] start\n`, 'utf8') } catch { /* ignore */ }

  serverPort = await pickPort()
  serverBaseUrl = `http://127.0.0.1:${serverPort}`
  serverProc = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: APP_ROOT,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      PORT: String(serverPort),
      STUDIO_DATA_DIR: DATA_DIR
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })

  const collect = (stream, prefix = '') => {
    stream.setEncoding('utf8')
    stream.on('data', (chunk) => {
      serverRecentLog = (serverRecentLog + chunk).slice(-4000)
      logLine(prefix + chunk)
    })
  }
  collect(serverProc.stdout)
  collect(serverProc.stderr, '[stderr] ')

  serverProc.on('exit', (code, signal) => {
    if (appQuitting) return
    const reason = code === null ? String(signal || '未知') : `退出码 ${code}`
    logLine(`\n[server exit] ${reason}\n`)
    if (serverStartupPhase) return
    serverProc = null
    if (mainWindow && !mainWindow.isDestroyed()) {
      dialog.showErrorBox(APP_NAME, `本地服务已停止（${reason}）。\n请重新打开题解工坊；如果反复失败，请查看日志：\n${serverLogFile}`)
    }
    app.quit()
  })

  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    if (serverProc && serverProc.exitCode !== null) break
    const health = await getHealth(serverPort)
    if (health?.ok) return health
    await sleep(250)
  }
  const tail = serverRecentLog.trim().split(/\r?\n/).slice(-6).join('\n')
  throw new Error(`本地服务启动失败${tail ? `：\n${tail}` : ''}`)
}

function stopServer() {
  if (!serverProc || serverProc.exitCode !== null) return
  try { serverProc.kill() } catch { /* ignore */ }
  serverProc = null
}

function wireWindowNavigation(win) {
  const appOrigin = new URL(serverBaseUrl).origin
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url)
      if (target.origin === appOrigin) return { action: 'deny' }
      if (['http:', 'https:', 'mailto:'].includes(target.protocol)) shell.openExternal(url)
    } catch { /* ignore malformed url */ }
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    try {
      const target = new URL(url)
      if (target.origin === appOrigin) return
      event.preventDefault()
      if (['http:', 'https:', 'mailto:'].includes(target.protocol)) shell.openExternal(url)
    } catch {
      event.preventDefault()
    }
  })
}

function createMainWindow() {
  if (!serverBaseUrl) return
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    title: APP_NAME,
    backgroundColor: '#F5F6F9',
    autoHideMenuBar: true,
    ...(fs.existsSync(ICON_PATH) ? { icon: ICON_PATH } : {}),
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  })

  wireWindowNavigation(mainWindow)
  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show()
  })
  mainWindow.on('close', (event) => {
    if (appQuitting) return
    event.preventDefault()
    hideToTray()
  })
  mainWindow.on('query-session-end', () => { appQuitting = true })
  mainWindow.on('closed', () => { mainWindow = null })
  mainWindow.loadURL(`${serverBaseUrl}/`)
}

function showMainWindow() {
  if (!serverBaseUrl) return
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function quitApp() {
  appQuitting = true
  app.quit()
}

function hideToTray() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.hide()
  if (tray && !trayTipShown) {
    trayTipShown = true
    try {
      tray.displayBalloon({
        iconType: 'info',
        title: APP_NAME,
        content: '已放到系统托盘，点图标可以重新打开；右键图标可退出。'
      })
    } catch { /* 系统通知不可用时忽略 */ }
  }
}

function createTray() {
  if (tray) return tray
  const icon = nativeImage.createFromPath(ICON_PATH)
  if (icon.isEmpty()) throw new Error('缺少托盘图标，请重新安装题解工坊')
  tray = new Tray(icon)
  tray.setToolTip(APP_NAME)
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开题解工坊', click: () => showMainWindow() },
    { type: 'separator' },
    { label: '退出题解工坊', click: () => quitApp() }
  ]))
  tray.on('click', () => showMainWindow())
  logLine('\n[tray] ready\n')
  return tray
}

function setupMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '退出', click: () => quitApp() }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createPrintWindow() {
  return new BrowserWindow({
    show: false,
    width: 1200,
    height: 1600,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false
    }
  })
}

async function generatePdfFromPrintPage() {
  const printWin = createPrintWindow()
  let settled = false
  let timer = null
  let onReady = null
  let onFailed = null
  let onLoadFail = null
  let onGone = null
  let onClosed = null

  const cleanup = () => {
    if (timer) clearTimeout(timer)
    if (onReady) ipcMain.removeListener('studio:print-ready', onReady)
    if (onFailed) ipcMain.removeListener('studio:print-failed', onFailed)
    if (onLoadFail) printWin.webContents.removeListener('did-fail-load', onLoadFail)
    if (onGone) printWin.webContents.removeListener('render-process-gone', onGone)
    if (onClosed) printWin.removeListener('closed', onClosed)
  }

  const waitReady = new Promise((resolve, reject) => {
    const finish = (err, value) => {
      if (settled) return
      settled = true
      cleanup()
      if (err) reject(err)
      else resolve(value)
    }
    timer = setTimeout(() => finish(new Error('生成 PDF 超时，请稍后重试')), 120000)
    onReady = (event, info) => {
      if (event.sender !== printWin.webContents) return
      finish(null, info || {})
    }
    onFailed = (event, info) => {
      if (event.sender !== printWin.webContents) return
      finish(new Error(info?.message || '排版失败'))
    }
    onLoadFail = (_event, code, desc, _url, isMainFrame) => {
      if (isMainFrame === false) return
      finish(new Error(`打印页加载失败：${desc || '未知错误'}（${code}）`))
    }
    onGone = (_event, details) => finish(new Error(`打印进程异常退出：${details?.reason || '未知原因'}`))
    onClosed = () => finish(new Error('打印窗口已关闭'))
    ipcMain.on('studio:print-ready', onReady)
    ipcMain.on('studio:print-failed', onFailed)
    printWin.webContents.on('did-fail-load', onLoadFail)
    printWin.webContents.on('render-process-gone', onGone)
    printWin.on('closed', onClosed)
  })
  // 避免在 loadURL 抛错前出现未处理的 Promise rejection
  waitReady.catch(() => {})

  try {
    await printWin.loadURL(`${serverBaseUrl}/print?run=1&desktop=1`)
    const info = await waitReady
    // 等 Paged.js 完成最后一次布局与样式绘制
    await sleep(300)
    const pdf = await printWin.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true
    })
    return { pdf, pages: Number(info?.pages) || 0 }
  } finally {
    cleanup()
    if (!printWin.isDestroyed()) printWin.destroy()
  }
}

async function doExportPdf(payload) {
  const suggested = sanitizeFileName(payload?.suggestedName || '题解讲义')
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: '导出 PDF',
    defaultPath: path.join(app.getPath('documents'), `${suggested}.pdf`),
    filters: [{ name: 'PDF 文件', extensions: ['pdf'] }]
  })
  if (canceled || !filePath) return { canceled: true }

  let target = filePath
  if (!/\.pdf$/i.test(target)) target += '.pdf'

  try {
    const { pdf, pages } = await generatePdfFromPrintPage()
    await fsp.writeFile(target, pdf)
    return { ok: true, path: target, fileName: path.basename(target), pages }
  } catch (err) {
    return { ok: false, error: err?.message || String(err) }
  }
}

function registerIpc() {
  ipcMain.handle('studio:export-pdf', async (event, payload = {}) => {
    if (!mainWindow || event.sender !== mainWindow.webContents) {
      return { ok: false, error: '无效的导出请求' }
    }
    if (exportInFlight) return { ok: false, error: '正在导出，请稍候' }
    exportInFlight = doExportPdf(payload).finally(() => { exportInFlight = null })
    return exportInFlight
  })
}

async function bootstrap() {
  try {
    if (IS_PACKAGED && !fs.existsSync(path.join(APP_ROOT, 'server', 'index.mjs'))) {
      throw new Error('安装目录缺少运行文件，请重新安装题解工坊')
    }
    ensureSeedData()
    await startServer()
    serverStartupPhase = false
    setupMenu()
    registerIpc()
    createTray()
    createMainWindow()
  } catch (err) {
    logLine(`\n[startup error] ${err?.stack || err}\n`)
    dialog.showErrorBox(APP_NAME, err?.message || '启动失败，请重新安装题解工坊')
    app.quit()
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showMainWindow()
  })
  app.on('activate', () => {
    showMainWindow()
  })
  app.on('before-quit', () => {
    appQuitting = true
    stopServer()
  })
  app.on('will-quit', () => {
    appQuitting = true
    stopServer()
    if (tray) {
      tray.destroy()
      tray = null
    }
  })
  app.on('window-all-closed', () => {
    if (appQuitting) app.quit()
  })
  app.whenReady().then(bootstrap)
}
