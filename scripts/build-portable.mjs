#!/usr/bin/env node
// 构建 Windows 便携分发包：题解工坊-v<version>-win-x64.zip
// 原则：只打包程序与公共题解；绝不包含 oj-auth.json / config.json / ai-config.json / ai-tasks.json / 个人预设
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const STAGE_PARENT = path.join(ROOT, '.qc', 'portable-stage')
const OUT_DIR = path.join(ROOT, 'release')
const PKG_NAME = '题解工坊'
const SEED_SRC = path.join(ROOT, 'server', 'data', 'studio')

function fail(msg) { console.error('ERROR:', msg); process.exit(1) }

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

const serverSrc = await fsp.readFile(path.join(ROOT, 'server', 'index.mjs'), 'utf8')
const version = (serverSrc.match(/version:\s*'([^']+)'/) || [])[1] || '0.0.0'
const solutions = JSON.parse(await fsp.readFile(path.join(SEED_SRC, 'solutions.json'), 'utf8'))
const problems = JSON.parse(await fsp.readFile(path.join(SEED_SRC, 'problems.json'), 'utf8'))
if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) fail('缺少 dist，请先执行 npm run build')

await fsp.rm(STAGE_PARENT, { recursive: true, force: true })
const stage = path.join(STAGE_PARENT, PKG_NAME)
const appDir = path.join(stage, 'app')
const dataDir = path.join(stage, 'data')
await fsp.mkdir(path.join(appDir, 'runtime'), { recursive: true })
await fsp.mkdir(path.join(dataDir, 'studio', 'assets'), { recursive: true })

// 1) 生成前端构建产物
await copyDir(path.join(ROOT, 'dist'), path.join(appDir, 'dist'))

// 2) 服务端源码（跳过本地数据目录）
await copyDir(path.join(ROOT, 'server'), path.join(appDir, 'server'), (src, ent) => {
  if (ent.isDirectory() && ent.name === 'data') return false
  if (ent.isFile() && /\.(log|tmp)$/i.test(ent.name)) return false
  return true
})

// 3) 服务端真正需要的运行时依赖（当前只有 classic-level 及其依赖树）
await copyRuntimePackage('classic-level', path.join(appDir, 'node_modules'), new Set())
await fsp.copyFile(path.join(ROOT, 'package.json'), path.join(appDir, 'package.json'))

// 4) 内置 Node 运行时（与服务端同版本）
const nodeExe = process.execPath
await fsp.copyFile(nodeExe, path.join(appDir, 'runtime', 'node.exe'))

// 5) 种子题解：只带公共题库与题解；个人预设、OJ 登录态、AI 配置一律不带
for (const f of ['problems.json', 'solutions.json', 'assets.json', 'catalog.json']) {
  const src = path.join(SEED_SRC, f)
  if (fs.existsSync(src)) await fsp.copyFile(src, path.join(dataDir, 'studio', f))
}
await fsp.writeFile(path.join(dataDir, 'studio', 'presets.json'), '[]', 'utf8')
const seedAssets = path.join(SEED_SRC, 'assets')
if (fs.existsSync(seedAssets)) await copyDir(seedAssets, path.join(dataDir, 'studio', 'assets'))

// 6) 启动脚本
const startCmd = [
  '@echo off',
  'setlocal',
  'set "PORT=3789"',
  'for %%I in ("%~dp0..\\data") do set "STUDIO_DATA_DIR=%%~fI"',
  'cd /d "%~dp0"',
  '"%~dp0runtime\\node.exe" "%~dp0server\\index.mjs"',
  ''
].join('\r\n')
await fsp.writeFile(path.join(appDir, 'start-server.cmd'), startCmd, 'ascii')

const launcherVbs = `Option Explicit
Dim sh, fso, base, cmdFile, url, i, ok
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
base = fso.GetParentFolderName(WScript.ScriptFullName)
url = "http://127.0.0.1:3789"
cmdFile = base & "\\app\\start-server.cmd"
If Not fso.FileExists(cmdFile) Then
  MsgBox "缺少 app\\start-server.cmd，请重新解压完整安装包。", 16, "题解工坊"
  WScript.Quit 1
End If
sh.CurrentDirectory = base & "\\app"
Function IsRunning()
  On Error Resume Next
  Dim req
  Set req = CreateObject("WinHttp.WinHttpRequest.5.1")
  req.SetTimeouts 300, 300, 500, 600
  req.Open "GET", url & "/api/health", False
  req.Send
  IsRunning = (Err.Number = 0 And req.Status = 200)
  Err.Clear
  On Error GoTo 0
End Function
ok = IsRunning()
If Not ok Then
  sh.Run """" & cmdFile & """", 0, False
  For i = 1 To 60
    WScript.Sleep 250
    If IsRunning() Then
      ok = True
      Exit For
    End If
  Next
End If
If Not ok Then
  MsgBox "启动失败：请确认已完整解压，且 3789 端口未被占用。", 16, "题解工坊"
  WScript.Quit 1
End If
sh.Run "cmd /c start """" """ & url & """", 0, False
`
await fsp.writeFile(path.join(stage, '启动题解工坊.vbs'), '\ufeff' + launcherVbs, 'utf16le')

const readme = `题解工坊 v${version}（Windows 便携版）
========================================

一、启动
1. 先把整个「题解工坊」文件夹解压到本机（例如 D:\\题解工坊），不要在压缩包预览窗口里直接双击。
2. 在 Edge 或 Chrome 中打开新东方 OJ（https://code.xdf.cn），使用你自己的教师账号登录。
3. 双击「启动题解工坊.vbs」，浏览器会自动打开 http://127.0.0.1:3789。
4. 首次打开会停在教师登录页：
   - 推荐点击「读取浏览器教师登录态」；
   - 或点击「改用令牌登录」，填入你自己的 OJ 令牌。
   本包不包含任何人的 OJ 登录态，登录信息只保存在本机 data 文件夹。

二、共享题解
本包已预置共享题解：${problems.length} 道题、${solutions.length} 条题解。
后续需要导入/导出题解包，在「设置」页的「题解数据包」中操作。

三、AI 生成
本包不包含任何 AI 账号、API Key 或 CLI 配置。
首次使用请进入「AI 生成 → 通道与风格」，添加并启用你自己的 AI 通道（API Key 或 CLI）。

四、数据、备份与升级
- 个人数据都在 data 文件夹（OJ 登录态、题解、预设、AI 配置）。
- 备份或换电脑：关闭程序后复制整个 data 文件夹。
- 升级新版本：只替换 app 文件夹和启动脚本，保留 data 文件夹。
- 不要把自己的 data 文件夹发给别人，其中可能包含你的登录态和 AI 密钥。

五、常见问题
- 双击没有反应或提示端口占用：确认已完整解压；重启电脑后再试。
- 读取浏览器登录态失败：先在 Edge / Chrome 登录新东方 OJ 后再试，或改用令牌登录。
- 本程序只监听本机 127.0.0.1，不对外网开放。
`
await fsp.writeFile(path.join(stage, '使用说明.txt'), '\ufeff' + readme, 'utf8')

// 7) 生成 Zip
await fsp.mkdir(OUT_DIR, { recursive: true })
const zipName = `题解工坊-v${version}-win-x64.zip`
const zipPath = path.join(OUT_DIR, zipName)
await fsp.rm(zipPath, { force: true })
const tar = spawnSync('tar.exe', ['-a', '-c', '-f', zipPath, PKG_NAME], { cwd: STAGE_PARENT, stdio: 'pipe', encoding: 'utf8' })
if (tar.status !== 0) fail('tar 压缩失败：' + (tar.stderr || tar.stdout || 'unknown'))
const stat = await fsp.stat(zipPath)

// 8) 生成清单，方便核对纯净性
const manifest = {
  name: PKG_NAME,
  version,
  file: zipName,
  bytes: stat.size,
  seed: { problems: problems.length, solutions: solutions.length },
  includesRuntimeNode: path.basename(nodeExe),
  excluded: ['oj-auth.json', 'config.json', 'ai-config.json', 'ai-tasks.json', 'presets.json 个人内容', 'problem-sources.json', '.qc/', '测试文件'],
  builtAt: new Date().toISOString()
}
await fsp.writeFile(path.join(OUT_DIR, 'portable-manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
console.log('BUILT', zipPath)
console.log(JSON.stringify(manifest, null, 2))
