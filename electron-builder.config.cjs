// Electron 打包配置（仅 Windows x64 安装包）
// 应用本体在 .qc/electron-stage/electron-app（由 scripts/build-electron-win.mjs 生成）
// 业务运行文件在 .qc/electron-stage/runtime → resources/app；共享题解种子在 resources/seed
const fs = require('node:fs')
const path = require('node:path')

const ROOT = __dirname
const STAGE = path.join(ROOT, '.qc', 'electron-stage')
const electronPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', 'electron', 'package.json'), 'utf8'))

module.exports = {
  appId: 'com.xdfoj.solutionstudio',
  productName: '题解工坊',
  electronVersion: electronPkg.version,
  electronDist: path.join(ROOT, 'node_modules', 'electron', 'dist'),
  directories: {
    app: path.join(STAGE, 'electron-app'),
    output: path.join(ROOT, '.qc', 'electron-out'),
    buildResources: path.join(ROOT, 'build')
  },
  // 只把 Electron 壳打进 app.asar；运行时文件全部走 extraResources，避免把前端依赖树重复塞进 asar
  files: ['electron/**/*', 'package.json', '!node_modules/**/*'],
  extraResources: [
    { from: path.join(STAGE, 'runtime'), to: 'app', filter: ['**/*'] },
    { from: path.join(STAGE, 'seed'), to: 'seed', filter: ['**/*'] }
  ],
  // electron-builder 默认会忽略 extraResources 里的 node_modules，这里在打包后把完整运行时补进去
  afterPack: async (context) => {
    const runtime = path.join(STAGE, 'runtime')
    const dest = path.join(context.appOutDir, 'resources', 'app')
    fs.mkdirSync(dest, { recursive: true })
    fs.cpSync(runtime, dest, { recursive: true, force: true })
  },
  asar: true,
  npmRebuild: false,
  publish: null,
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: path.join(ROOT, 'build', 'icon.ico'),
    requestedExecutionLevel: 'asInvoker',
    artifactName: '题解工坊-Setup-${version}-x64.${ext}'
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowElevation: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: '题解工坊',
    uninstallDisplayName: '题解工坊',
    language: '2052',
    installerLanguages: ['zh_CN'],
    runAfterFinish: true,
    deleteAppDataOnUninstall: false
  }
}
