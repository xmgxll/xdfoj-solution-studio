#!/usr/bin/env node
// 构建 Windows Electron 安装包：题解工坊-Setup-<version>-x64.exe
// 原则：只打包程序与公共题解；绝不包含 oj-auth.json / config.json / ai-config.json / ai-tasks.json / 个人预设
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const STAGE = path.join(ROOT, '.qc', 'electron-stage')
const APP_STAGE = path.join(STAGE, 'electron-app')
const RUNTIME_STAGE = path.join(STAGE, 'runtime')
const SEED_STAGE = path.join(STAGE, 'seed')
const OUT_DIR = path.join(ROOT, 'release')
const BUILDER_OUT = path.join(ROOT, '.qc', 'electron-out')
const PKG_NAME = '题解工坊'
const SEED_SRC = path.join(ROOT, 'server', 'data', 'studio')

function fail(msg) {
  console.error('ERROR:', msg)
  process.exit(1)
}

async function copyDir(src, dest, filter) {
  await fsp.mkdir(dest, { recursive: true })
  for (const ent of await fsp.readdir(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name)
    const d = path.join(dest, ent.name)
    if (filter && !filter(s, ent)) continue
    if (ent.isDirectory()) await copyDir(s, d, filter)
    else if (ent.isFile()) await fsp.copyFile(s, d)
  }
}

async function copyRuntimePackage(name, destModules, seen) {
  if (seen.has(name)) return
  seen.add(name)
  const src = path.join(ROOT, 'node_modules', name)
  if (!fs.existsSync(path.join(src, 'package.json'))) throw new Error(`缺少运行时依赖：${name}（先执行 npm ci）`)
  await copyDir(src, path.join(destModules, name))
  const pkg = JSON.parse(await fsp.readFile(path.join(src, 'package.json'), 'utf8'))
  const deps = { ...(pkg.dependencies || {}), ...(pkg.optionalDependencies || {}) }
  for (const dep of Object.keys(deps)) await copyRuntimePackage(dep, destModules, seen)
}

function walkFiles(dir, base = dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) walkFiles(full, base, out)
    else if (ent.isFile()) out.push(path.relative(base, full))
  }
  return out
}

const serverSrc = await fsp.readFile(path.join(ROOT, 'server', 'index.mjs'), 'utf8')
const version = (serverSrc.match(/version:\s*'([^']+)'/) || [])[1] || '0.0.0'
const solutions = JSON.parse(await fsp.readFile(path.join(SEED_SRC, 'solutions.json'), 'utf8'))
const problems = JSON.parse(await fsp.readFile(path.join(SEED_SRC, 'problems.json'), 'utf8'))

if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) fail('缺少 dist，请先执行 npm run build')
if (!fs.existsSync(path.join(ROOT, 'electron', 'main.mjs'))) fail('缺少 electron/main.mjs')
if (!fs.existsSync(path.join(ROOT, 'electron', 'preload.cjs'))) fail('缺少 electron/preload.cjs')
if (!fs.existsSync(path.join(ROOT, 'build', 'icon.ico'))) fail('缺少 build/icon.ico')

// Electron 45 默认在首次使用 electron 时才下载二进制；打包前先确保运行时已就绪
const electronExe = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
if (!fs.existsSync(electronExe)) {
  const installScript = path.join(ROOT, 'node_modules', 'electron', 'install.js')
  if (!fs.existsSync(installScript)) fail('缺少 electron 依赖，请先执行 npm install')
  console.log('Electron 运行时未下载，正在下载...')
  const dl = spawnSync(process.execPath, [installScript], {
    cwd: ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      ELECTRON_MIRROR: process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/'
    }
  })
  if (dl.status !== 0 || !fs.existsSync(electronExe)) fail('Electron 运行时下载失败，请检查网络或手动执行 npx install-electron')
}

await fsp.rm(STAGE, { recursive: true, force: true })
await fsp.mkdir(path.join(APP_STAGE, 'electron'), { recursive: true })
await fsp.mkdir(path.join(RUNTIME_STAGE, 'node_modules'), { recursive: true })
await fsp.mkdir(path.join(SEED_STAGE, 'studio', 'assets'), { recursive: true })

// 1) Electron 壳（很小，只含主进程与 preload）
for (const f of ['main.mjs', 'preload.cjs', 'icon.ico']) {
  const src = path.join(ROOT, 'electron', f)
  if (fs.existsSync(src)) await fsp.copyFile(src, path.join(APP_STAGE, 'electron', f))
}
const appPkg = {
  name: 'xdfoj-solution-studio',
  productName: PKG_NAME,
  version,
  description: '题解工坊 — 新东方 OJ 题解管理与 PDF 讲义导出系统（本地优先）',
  author: 'XDFOJ',
  private: true,
  type: 'module',
  main: 'electron/main.mjs'
}
await fsp.writeFile(path.join(APP_STAGE, 'package.json'), JSON.stringify(appPkg, null, 2) + '\n', 'utf8')

// 2) 前端与服务端运行文件（不放 server/data）
await copyDir(path.join(ROOT, 'dist'), path.join(RUNTIME_STAGE, 'dist'))
await copyDir(path.join(ROOT, 'server'), path.join(RUNTIME_STAGE, 'server'), (src, ent) => {
  if (ent.isDirectory() && ent.name === 'data') return false
  if (ent.isFile() && /\.(log|tmp)$/i.test(ent.name)) return false
  if (ent.name === '.DS_Store' || ent.name === 'Thumbs.db') return false
  return true
})

// 3) 服务端真正需要的运行时依赖（classic-level 及其依赖树）
await copyRuntimePackage('classic-level', path.join(RUNTIME_STAGE, 'node_modules'), new Set())
await fsp.writeFile(
  path.join(RUNTIME_STAGE, 'package.json'),
  JSON.stringify({ name: 'xdfoj-solution-studio-runtime', private: true, type: 'module' }, null, 2) + '\n',
  'utf8'
)

// 4) 种子题解：只带公共题库与题解；个人预设、OJ 登录态、AI 配置一律不带
for (const f of ['problems.json', 'solutions.json', 'assets.json', 'catalog.json']) {
  const src = path.join(SEED_SRC, f)
  if (fs.existsSync(src)) await fsp.copyFile(src, path.join(SEED_STAGE, 'studio', f))
}
await fsp.writeFile(path.join(SEED_STAGE, 'studio', 'presets.json'), '[]', 'utf8')
const seedAssets = path.join(SEED_SRC, 'assets')
if (fs.existsSync(seedAssets)) await copyDir(seedAssets, path.join(SEED_STAGE, 'studio', 'assets'))

// 5) 打包前纯净性检查：绝不允许把个人配置/登录态带进安装包
const forbidden = new Set([
  'oj-auth.json',
  'config.json',
  'ai-config.json',
  'ai-tasks.json',
  'ai-styles.json',
  'problem-sources.json'
])
const stagedFiles = walkFiles(STAGE)
const leaked = stagedFiles.filter((rel) => forbidden.has(path.basename(rel)))
if (leaked.length) fail('暂存目录出现禁止打包的个人配置文件：' + leaked.join(', '))
if (stagedFiles.some((rel) => /(^|[\\/])server[\\/]data([\\/]|$)/.test(rel))) fail('暂存目录包含 server/data')
const stagedPresets = JSON.parse(await fsp.readFile(path.join(SEED_STAGE, 'studio', 'presets.json'), 'utf8'))
if (!Array.isArray(stagedPresets) || stagedPresets.length) fail('种子 presets.json 必须为空数组')

// 6) 调用 electron-builder 生成 Windows NSIS 安装包
const builderCli = path.join(ROOT, 'node_modules', 'electron-builder', 'cli.js')
if (!fs.existsSync(builderCli)) fail('缺少 electron-builder，请先执行 npm install')
const buildRes = spawnSync(
  process.execPath,
  [builderCli, '--win', 'nsis', '--x64', '--config', path.join(ROOT, 'electron-builder.config.cjs'), '--publish', 'never'],
  {
    cwd: ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      ELECTRON_MIRROR: process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/',
      ELECTRON_BUILDER_BINARIES_MIRROR:
        process.env.ELECTRON_BUILDER_BINARIES_MIRROR || 'https://npmmirror.com/mirrors/electron-builder-binaries/',
      CSC_IDENTITY_AUTO_DISCOVERY: process.env.CSC_IDENTITY_AUTO_DISCOVERY || 'false'
    }
  }
)
if (buildRes.status !== 0) fail('electron-builder 构建失败')

// 7) 把安装包复制到 release/ 并生成清单
const installerName = `${PKG_NAME}-Setup-${version}-x64.exe`
const builtInstaller = path.join(BUILDER_OUT, installerName)
if (!fs.existsSync(builtInstaller)) fail(`未找到安装包：${builtInstaller}`)
await fsp.mkdir(OUT_DIR, { recursive: true })
const outInstaller = path.join(OUT_DIR, installerName)
await fsp.copyFile(builtInstaller, outInstaller)
const stat = await fsp.stat(outInstaller)
const sha256 = crypto.createHash('sha256').update(await fsp.readFile(outInstaller)).digest('hex').toUpperCase()

const manifest = {
  name: PKG_NAME,
  version,
  runtime: 'electron',
  platform: 'win32-x64',
  file: installerName,
  bytes: stat.size,
  sha256,
  seed: { problems: problems.length, solutions: solutions.length },
  dataDir: '%APPDATA%\\题解工坊\\data',
  excluded: [
    'oj-auth.json',
    'config.json',
    'ai-config.json',
    'ai-tasks.json',
    'ai-styles.json',
    'presets.json 个人内容',
    'problem-sources.json',
    'server/data/',
    '.qc/',
    '测试文件'
  ],
  builtAt: new Date().toISOString()
}
await fsp.writeFile(path.join(OUT_DIR, 'electron-windows-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8')
console.log('BUILT', outInstaller)
console.log(JSON.stringify(manifest, null, 2))
