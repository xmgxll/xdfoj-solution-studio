// 一次性迁移：把旧版存在浏览器 IndexedDB（xdfoj-solution-studio）里的题库 / 题解 / 预设 / 图片
// 搬到本地硬盘数据库（server/data/studio/）。仅在「本地硬盘库为空 且 旧浏览器库存在」时执行一次。
import { loadState, batch, uploadAsset } from './remotedb'

const LEGACY_DB = 'xdfoj-solution-studio'

function readStore(db, name) {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(name, 'readonly')
      const req = tx.objectStore(name).getAll()
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : [])
      req.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

function openLegacy() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(LEGACY_DB)
    req.onerror = () => reject(req.error || new Error('无法打开旧版 IndexedDB'))
    req.onsuccess = () => resolve(req.result)
  })
}

export async function migrateLegacyIndexedDbIfNeeded() {
  try {
    if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') return null
    const dbs = await indexedDB.databases()
    if (!dbs.some((d) => d && d.name === LEGACY_DB)) return null

    // 硬盘库已有数据就不动（避免覆盖）
    const current = await loadState()
    if (current.problems.length || current.solutions.length || current.presets.length || current.assets.length) return null

    const db = await openLegacy()
    const [rawProblems, rawSolutions, rawPresets, rawAssets] = await Promise.all([
      readStore(db, 'problems'),
      readStore(db, 'solutions'),
      readStore(db, 'presets'),
      readStore(db, 'assets')
    ])
    db.close()

    const now = new Date().toISOString()
    const problems = rawProblems
      .filter((p) => p && p.id && p.ojId)
      // 旧库里可能残留题面快照字段，这里只保留本地字段（题面不落库）
      .map((p) => ({
        id: p.id,
        ojId: String(p.ojId || '').trim().toUpperCase(),
        listName: p.listName || '',
        createdAt: p.createdAt || now,
        updatedAt: p.updatedAt || ''
      }))
    const problemIds = new Set(problems.map((p) => p.id))
    const solutions = rawSolutions.filter((s) => s && s.id && problemIds.has(s.problemId))
    const presets = rawPresets.filter((p) => p && p.id)

    if (!problems.length && !solutions.length) {
      try { indexedDB.deleteDatabase(LEGACY_DB) } catch { /* ignore */ }
      return null
    }

    let assets = 0
    for (const a of rawAssets) {
      if (!a || !a.id || !a.blob) continue
      try {
        await uploadAsset(a.id, a.blob, a.type || a.blob.type || 'image/png', a.name || a.id)
        assets++
      } catch (e) {
        console.warn('[migrate] 图片迁移失败，已跳过：', a.id, e.message || e)
      }
    }
    await batch({ problemsPut: problems, solutionsPut: solutions, presetsPut: presets })

    // 迁移成功后删除旧浏览器库，避免下次重复迁移
    await new Promise((resolve) => {
      try {
        const req = indexedDB.deleteDatabase(LEGACY_DB)
        req.onsuccess = req.onerror = req.onblocked = () => resolve()
      } catch { resolve() }
    })
    console.log(`[migrate] 已从浏览器 IndexedDB 迁移到本地硬盘：${problems.length} 题 / ${solutions.length} 解 / ${assets} 图`)
    return { problems: problems.length, solutions: solutions.length, assets }
  } catch (e) {
    console.warn('[migrate] 旧版 IndexedDB 迁移跳过：', e.message || e)
    return null
  }
}