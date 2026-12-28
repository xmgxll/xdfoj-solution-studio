// 本地硬盘数据存储（不依赖浏览器 IndexedDB）
// 数据目录默认：server/data/studio/（已 gitignore）
//   problems.json   题目（仅本地字段：id / ojId / listName / createdAt / updatedAt）
//   solutions.json  题解
//   presets.json    导出预设
//   assets.json + assets/<id>  题解中引用的图片
//   catalog.json    XDFOJ 题目目录（题号 / 标题 / 难度 / 知识点，来自 OJ 列表接口，不含题面正文）
// 写入方式：内存为准 + 原子写（写 .tmp 再 rename），同一文件的写操作串行排队。
import fsp from 'node:fs/promises'
import path from 'node:path'

const DEFAULTS = () => ({
  problems: [],
  solutions: [],
  presets: [],
  assets: [],
  catalog: { mode: '', syncedAt: '', total: 0, items: [] }
})

export function createStore(dataDir) {
  const assetsDir = path.join(dataDir, 'assets')
  const fileOf = {
    problems: path.join(dataDir, 'problems.json'),
    solutions: path.join(dataDir, 'solutions.json'),
    presets: path.join(dataDir, 'presets.json'),
    assets: path.join(dataDir, 'assets.json'),
    catalog: path.join(dataDir, 'catalog.json')
  }
  const data = DEFAULTS()
  const maps = { problems: new Map(), solutions: new Map(), presets: new Map(), assets: new Map() }
  const chains = new Map()
  let loaded = false

  function enqueue(key, task) {
    const prev = chains.get(key) || Promise.resolve()
    const next = prev.then(task, task)
    chains.set(key, next.then(() => {}, () => {}))
    return next
  }

  function writeJson(key, obj) {
    const file = fileOf[key]
    return enqueue(key, async () => {
      await fsp.mkdir(dataDir, { recursive: true })
      const tmp = file + '.tmp'
      await fsp.writeFile(tmp, JSON.stringify(obj), 'utf8')
      await fsp.rename(tmp, file)
    })
  }

  async function readJson(key, fallback) {
    try {
      const raw = await fsp.readFile(fileOf[key], 'utf8')
      const parsed = JSON.parse(raw)
      if (Array.isArray(fallback)) return Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : fallback)
      return parsed && typeof parsed === 'object' ? { ...fallback, ...parsed } : fallback
    } catch {
      return fallback
    }
  }

  function rebuildMaps() {
    maps.problems = new Map(data.problems.map((p) => [p.id, p]))
    maps.solutions = new Map(data.solutions.map((s) => [s.id, s]))
    maps.presets = new Map(data.presets.map((p) => [p.id, p]))
    maps.assets = new Map(data.assets.map((a) => [a.id, a]))
  }

  async function load() {
    if (loaded) return
    await fsp.mkdir(assetsDir, { recursive: true })
    const [problems, solutions, presets, assets, catalog] = await Promise.all([
      readJson('problems', []),
      readJson('solutions', []),
      readJson('presets', []),
      readJson('assets', []),
      readJson('catalog', DEFAULTS().catalog)
    ])
    data.problems = problems.filter((p) => p && p.id && p.ojId)
    data.solutions = solutions.filter((s) => s && s.id && s.problemId)
    data.presets = presets.filter((p) => p && p.id)
    data.assets = assets.filter((a) => a && a.id)
    data.catalog = {
      mode: catalog.mode || '',
      syncedAt: catalog.syncedAt || '',
      total: Number(catalog.total) || (Array.isArray(catalog.items) ? catalog.items.length : 0),
      items: Array.isArray(catalog.items) ? catalog.items : []
    }
    rebuildMaps()
    loaded = true
  }

  /* ---------------- 状态读取 ---------------- */

  function getState() {
    return {
      problems: data.problems,
      solutions: data.solutions,
      presets: data.presets,
      assets: data.assets.map(({ id, type, name, createdAt, size }) => ({ id, type, name, createdAt, size: size || 0 })),
      catalogMeta: { mode: data.catalog.mode, syncedAt: data.catalog.syncedAt, total: data.catalog.total, count: data.catalog.items.length }
    }
  }

  function getCatalog() {
    return data.catalog
  }

  /* ---------------- 批量写入（原子：一次改内存、一次落盘） ---------------- */

  async function batch(payload = {}) {
    const putList = (arr) => (Array.isArray(arr) ? arr.filter((x) => x && x.id) : [])
    const delList = (arr) => (Array.isArray(arr) ? arr.filter(Boolean).map(String) : [])
    const dirty = { problems: false, solutions: false, presets: false }
    const result = { problems: 0, solutions: 0, presets: 0 }

    const applyPut = (kind, items) => {
      const map = maps[kind]
      for (const item of items) {
        const prev = map.get(item.id)
        if (prev) Object.assign(prev, item)
        else {
          const copy = JSON.parse(JSON.stringify(item))
          data[kind].push(copy)
          map.set(copy.id, copy)
        }
        dirty[kind] = true
        result[kind]++
      }
    }
    const applyDel = (kind, ids) => {
      if (!ids.length) return
      const map = maps[kind]
      let removed = 0
      for (const id of ids) if (map.delete(id)) removed++
      if (removed) {
        data[kind] = data[kind].filter((x) => map.has(x.id))
        dirty[kind] = true
      }
    }

    applyPut('problems', putList(payload.problemsPut))
    applyPut('solutions', putList(payload.solutionsPut))
    applyPut('presets', putList(payload.presetsPut))
    applyDel('problems', delList(payload.problemsDel))
    applyDel('solutions', delList(payload.solutionsDel))
    applyDel('presets', delList(payload.presetsDel))

    const jobs = []
    for (const kind of ['problems', 'solutions', 'presets']) {
      if (dirty[kind]) jobs.push(writeJson(kind, data[kind]))
    }
    await Promise.all(jobs)
    return result
  }

  /* ---------------- 图片资源 ---------------- */

  const safeAssetId = (id) => /^[A-Za-z0-9_-]{1,80}$/.test(String(id || ''))

  async function putAsset(id, buffer, type = 'image/png', name = '') {
    if (!safeAssetId(id)) throw new Error('非法的图片资源 ID')
    await fsp.mkdir(assetsDir, { recursive: true })
    await fsp.writeFile(path.join(assetsDir, id), buffer)
    const meta = { id, type: type || 'image/png', name: name || id, createdAt: new Date().toISOString(), size: buffer.length }
    const prev = maps.assets.get(id)
    if (prev) Object.assign(prev, meta)
    else {
      data.assets.push(meta)
      maps.assets.set(id, meta)
    }
    await writeJson('assets', data.assets)
    return meta
  }

  async function getAsset(id) {
    if (!safeAssetId(id)) return null
    const meta = maps.assets.get(id)
    if (!meta) return null
    try {
      const buffer = await fsp.readFile(path.join(assetsDir, id))
      return { meta, buffer }
    } catch {
      return null
    }
  }

  async function deleteAsset(id) {
    if (!safeAssetId(id)) return
    if (maps.assets.delete(id)) {
      data.assets = data.assets.filter((a) => a.id !== id)
      await fsp.rm(path.join(assetsDir, id), { force: true })
      await writeJson('assets', data.assets)
    }
  }

  /* ---------------- 目录（OJ 题目清单） ---------------- */

  async function saveCatalog({ mode = 'real', syncedAt = '', total = 0, items = [] }) {
    data.catalog = { mode, syncedAt, total: Number(total) || items.length, items }
    await writeJson('catalog', data.catalog)
    return data.catalog
  }

  /** 把 OJ 目录里的题号登记进本地题库：已存在的不动（保留题解 / 题单 / 时间），缺失的新增一条极简记录 */
  async function mergeCatalog(items = []) {
    const existingOj = new Set(data.problems.map((p) => String(p.ojId || '').trim().toUpperCase()))
    const existingIds = new Set(data.problems.map((p) => p.id))
    const now = new Date().toISOString()
    let added = 0
    for (const it of items) {
      const ojId = String(it?.ojId || '').trim().toUpperCase()
      if (!ojId || existingOj.has(ojId)) continue
      let id = 'oj-' + ojId.toLowerCase()
      if (existingIds.has(id)) id = id + '-' + Math.random().toString(36).slice(2, 6)
      const problem = { id, ojId, listName: '', createdAt: now, updatedAt: '' }
      data.problems.push(problem)
      maps.problems.set(id, problem)
      existingOj.add(ojId)
      existingIds.add(id)
      added++
    }
    if (added) await writeJson('problems', data.problems)
    return { added, total: data.problems.length }
  }

  /* ---------------- 存储占用信息 ---------------- */

  async function stats() {
    let bytes = 0
    const files = []
    const addSize = async (label, p) => {
      try {
        const st = await fsp.stat(p)
        if (st.isFile()) { bytes += st.size; files.push({ name: label, size: st.size }) }
      } catch { /* ignore */ }
    }
    for (const [k, p] of Object.entries(fileOf)) await addSize(k + '.json', p)
    try {
      for (const ent of await fsp.readdir(assetsDir, { withFileTypes: true })) {
        if (ent.isFile()) await addSize('assets/' + ent.name, path.join(assetsDir, ent.name))
      }
    } catch { /* ignore */ }
    return { dir: dataDir, bytes, files, counts: { problems: data.problems.length, solutions: data.solutions.length, presets: data.presets.length, assets: data.assets.length, catalog: data.catalog.items.length } }
  }

  return { load, getState, getCatalog, batch, putAsset, getAsset, deleteAsset, saveCatalog, mergeCatalog, stats }
}