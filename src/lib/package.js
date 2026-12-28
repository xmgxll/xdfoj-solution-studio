// 题解数据包（.zip）导入导出 —— 格式 v1
// 包结构：
//   manifest.json
//   problems/<ojId 或 id>.json   { ...problem, solutions: [...] }
//   assets/<assetId>.<ext>
import JSZip from 'jszip'
import { db, dbTransaction } from './db'
import { state, solutionsOf } from './store'
import { uid, nowISO, todayStamp, readLS, writeLS, safeFileName } from './utils'

export const PACKAGE_FORMAT = 'xdfoj-solution-package'
export const PACKAGE_VERSION = 1

const STATEMENT_FIELDS = ['description', 'inputDesc', 'outputDesc', 'samples', 'hint']

function collectAssetIds(obj, set = new Set()) {
  if (!obj) return set
  if (typeof obj === 'string') {
    const re = /asset:\/\/([A-Za-z0-9_-]+)/g
    let m
    while ((m = re.exec(obj))) set.add(m[1])
  } else if (Array.isArray(obj)) {
    obj.forEach((x) => collectAssetIds(x, set))
  } else if (typeof obj === 'object') {
    Object.values(obj).forEach((x) => collectAssetIds(x, set))
  }
  return set
}

/**
 * 生成数据包 Blob
 * @param {object} opts { scope:'all'|'selected'|'list', problemIds:string[], listName:string, include:{snapshots:boolean, assets:boolean, notes:boolean, solutionsOnly:boolean} }
 */
export async function buildPackage(opts) {
  const include = {
    snapshots: true, assets: true, notes: true, solutionsOnly: false,
    ...(opts.include || {})
  }
  let problems = []
  if (opts.scope === 'selected') {
    const set = new Set(opts.problemIds || [])
    problems = state.problems.filter((p) => set.has(p.id))
  } else if (opts.scope === 'list') {
    problems = state.problems.filter((p) => p.listName === opts.listName)
  } else {
    problems = [...state.problems]
  }
  if (!problems.length) throw new Error('所选范围内没有题目')

  const zip = new JSZip()
  const assetIds = new Set()
  let solutionCount = 0
  const usedNames = new Set()

  for (const p of problems) {
    const sols = solutionsOf(p.id).map((s) => {
      const copy = JSON.parse(JSON.stringify(s))
      if (!include.notes) {
        copy.notes = ''
        copy.includeNotesInPdf = false
      }
      return copy
    })
    solutionCount += sols.length

    const out = JSON.parse(JSON.stringify(p))
    if (include.solutionsOnly || !include.snapshots) {
      for (const f of STATEMENT_FIELDS) delete out[f]
      out.statementIncluded = false
    } else {
      out.statementIncluded = true
    }
    out.solutions = sols
    collectAssetIds(out, assetIds)

    let base = safeFileName(p.ojId || p.title || p.id, p.id)
    let name = base
    let n = 2
    while (usedNames.has(name.toLowerCase())) name = `${base}-${n++}`
    usedNames.add(name.toLowerCase())
    zip.file(`problems/${name}.json`, JSON.stringify(out, null, 2))
  }

  let assetCount = 0
  if (include.assets) {
    for (const id of assetIds) {
      const rec = await db.assets.get(id)
      if (rec?.blob) {
        const ext = (rec.name || '').includes('.') ? rec.name.split('.').pop() : (rec.type || 'image/png').split('/')[1] || 'png'
        zip.file(`assets/${id}.${ext}`, rec.blob)
        assetCount++
      }
    }
  }

  const manifest = {
    format: PACKAGE_FORMAT,
    version: PACKAGE_VERSION,
    app: '题解工坊 · XDFOJ 题解系统',
    exportedAt: nowISO(),
    scope: opts.scope,
    listName: opts.scope === 'list' ? (opts.listName || '') : undefined,
    counts: { problems: problems.length, solutions: solutionCount, assets: assetCount },
    include
  }
  zip.file('manifest.json', JSON.stringify(manifest, null, 2))
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } })
  return { blob, manifest }
}

export async function exportPackage(opts) {
  const { blob, manifest } = await buildPackage(opts)
  const filename = `题解包-${todayStamp()}.zip`
  const history = readLS('studio:exportHistory', [])
  history.unshift({ at: nowISO(), filename, counts: manifest.counts, scope: opts.scope })
  writeLS('studio:exportHistory', history.slice(0, 8))
  writeLS('studio:lastPackageExport', { at: nowISO(), filename, counts: manifest.counts })
  return { blob, filename, manifest }
}

/**
 * 导入数据包
 * @param {File|Blob} file
 * @param {object} opts { mode: 'merge' | 'overwrite', importAssets: boolean, importNotes: boolean }
 */
export async function importPackage(file, opts = {}) {
  const mode = opts.mode === 'overwrite' ? 'overwrite' : 'merge'
  const importAssets = opts.importAssets !== false
  const importNotes = opts.importNotes !== false

  let zip
  try {
    zip = await JSZip.loadAsync(file)
  } catch {
    throw new Error('无法解析文件，请确认选择的是 .zip 题解数据包')
  }
  const manifestFile = zip.file('manifest.json')
  if (!manifestFile) throw new Error('数据包缺少 manifest.json，不是有效的题解数据包')
  let manifest
  try {
    manifest = JSON.parse(await manifestFile.async('string'))
  } catch {
    throw new Error('manifest.json 解析失败')
  }
  if (manifest.format !== PACKAGE_FORMAT) throw new Error('数据包格式不匹配（需要 xdfoj-solution-package）')
  if (Number(manifest.version) > PACKAGE_VERSION) throw new Error(`数据包版本 v${manifest.version} 高于当前支持的 v${PACKAGE_VERSION}，请升级程序`)

  // 1. 资源
  let assetCount = 0
  if (importAssets) {
    const assetFiles = Object.values(zip.files).filter((f) => !f.dir && f.name.startsWith('assets/'))
    for (const f of assetFiles) {
      const base = f.name.slice('assets/'.length)
      const id = base.replace(/\.[^.]+$/, '')
      if (!id) continue
      const blob = await f.async('blob')
      const ext = (base.split('.').pop() || 'png').toLowerCase()
      const type = blob.type && blob.type.startsWith('image/') ? blob.type : `image/${ext === 'jpg' ? 'jpeg' : ext}`
      await db.assets.put({ id, blob, type, name: base, createdAt: nowISO() })
      if (!state.assetUrls[id]) {
        state.assetUrls[id] = URL.createObjectURL(blob)
      }
      assetCount++
    }
  }

  // 2. 题目
  const problemFiles = Object.values(zip.files).filter((f) => !f.dir && /^problems\/.+\.json$/i.test(f.name))
  if (!problemFiles.length) throw new Error('数据包中没有题目文件（problems/*.json）')

  const summary = { added: 0, updated: 0, merged: 0, solutionsAdded: 0, assets: assetCount, problems: 0, names: [] }

  for (const f of problemFiles) {
    let data
    try {
      data = JSON.parse(await f.async('string'))
    } catch {
      console.warn('跳过无法解析的题目文件', f.name)
      continue
    }
    const solsIn = Array.isArray(data.solutions) ? data.solutions : []
    const pdata = { ...data }
    delete pdata.solutions
    const now = nowISO()
    const ojKey = String(pdata.ojId || '').toLowerCase()
    const existing = state.problems.find((p) =>
      (ojKey && String(p.ojId || '').toLowerCase() === ojKey) ||
      (!ojKey && pdata.title && p.title === pdata.title && !p.ojId)
    )

    const cleanSol = (s, problemId, orderIdx) => {
      const copy = JSON.parse(JSON.stringify(s))
      copy.id = uid('s')
      copy.problemId = problemId
      copy.orderIdx = orderIdx
      copy.createdAt = copy.createdAt || now
      copy.updatedAt = now
      copy.codes = (copy.codes || []).map((c) => ({ id: uid('code'), lang: c.lang || 'cpp', code: c.code || '' }))
      if (!importNotes) {
        copy.notes = ''
        copy.includeNotesInPdf = false
      }
      return copy
    }

    if (existing && mode === 'merge') {
      // 保留本地题面，合并两边的解法（按标题去重）
      const localSols = solutionsOf(existing.id)
      const titles = new Set(localSols.map((s) => (s.title || '').trim()))
      let idx = localSols.length ? Math.max(...localSols.map((s) => s.orderIdx ?? 0)) + 1 : 0
      const toAdd = []
      for (const s of solsIn) {
        const t = String(s.title || '').trim()
        if (t && titles.has(t)) continue
        titles.add(t)
        toAdd.push(cleanSol(s, existing.id, idx++))
      }
      if (toAdd.length) {
        await db.solutions.bulkPut(toAdd)
        state.solutions.push(...toAdd)
        summary.solutionsAdded += toAdd.length
        existing.updatedAt = now
        await db.problems.put(JSON.parse(JSON.stringify(existing)))
      }
      summary.merged++
      summary.names.push(existing.title)
    } else if (existing && mode === 'overwrite') {
      // 覆盖旧题解与题面
      const oldSols = solutionsOf(existing.id)
      const newSols = solsIn.map((s, i) => cleanSol(s, existing.id, i))
      await dbTransaction(async () => {
        await db.solutions.bulkDelete(oldSols.map((s) => s.id))
        await db.solutions.bulkPut(newSols)
        await db.problems.put(JSON.parse(JSON.stringify({ ...existing, ...pdata, id: existing.id, createdAt: existing.createdAt, updatedAt: now })))
      })
      state.solutions = state.solutions.filter((s) => s.problemId !== existing.id).concat(newSols)
      Object.assign(existing, pdata, { id: existing.id, updatedAt: now })
      summary.updated++
      summary.solutionsAdded += newSols.length
      summary.names.push(existing.title)
    } else {
      const newProblem = {
        id: uid('p'),
        ojId: pdata.ojId || '',
        ojUrl: pdata.ojUrl || (pdata.ojId ? `https://code.xdf.cn/oj/problem/${pdata.ojId}` : ''),
        title: pdata.title || '未命名题目',
        difficulty: pdata.difficulty || '',
        timeLimit: pdata.timeLimit || '1000 MS',
        memoryLimit: pdata.memoryLimit || '256 MB',
        tags: pdata.tags || [],
        listName: pdata.listName || '',
        description: pdata.description || '',
        inputDesc: pdata.inputDesc || '',
        outputDesc: pdata.outputDesc || '',
        samples: pdata.samples || [],
        hint: pdata.hint || '',
        snapshotAt: pdata.snapshotAt || now,
        createdAt: pdata.createdAt || now,
        updatedAt: now
      }
      const newSols = solsIn.map((s, i) => cleanSol(s, newProblem.id, i))
      await dbTransaction(async () => {
        await db.problems.put(newProblem)
        if (newSols.length) await db.solutions.bulkPut(newSols)
      })
      state.problems.unshift(newProblem)
      state.solutions.push(...newSols)
      summary.added++
      summary.solutionsAdded += newSols.length
      summary.names.push(newProblem.title)
    }
    summary.problems++
  }

  return summary
}