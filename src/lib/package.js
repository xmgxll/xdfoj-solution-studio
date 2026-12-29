// 题解数据包（.zip）导入导出 —— 格式 v2
// 说明：本地数据库不保存题面，所以数据包只包含「题号 + 题解」+ 题解里引用的图片资源；
// 接收方导入后，打开题目 / 导出 PDF 时按题号从 XDFOJ 实时获取题面。
// 包结构：
//   manifest.json
//   problems/<ojId 或 id>.json   { id?, ojId, createdAt, updatedAt, solutions: [...] }
//   assets/<assetId>.<ext>
import JSZip from 'jszip'
import { state, solutionsOf, getAssetBlob } from './store'
import { batch, uploadAsset, assetUrl } from './remotedb'
import { uid, nowISO, todayStamp, readLS, writeLS, safeFileName } from './utils'

export const PACKAGE_FORMAT = 'xdfoj-solution-package'
export const PACKAGE_VERSION = 2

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
 * @param {object} opts { scope:'all'|'selected', problemIds:string[], include:{assets:boolean, notes:boolean} }
 */
export async function buildPackage(opts) {
  const include = {
    assets: true, notes: true,
    ...(opts.include || {})
  }
  let problems = []
  if (opts.scope === 'selected') {
    const set = new Set(opts.problemIds || [])
    problems = state.problems.filter((p) => set.has(p.id))
  } else {
    problems = [...state.problems]
  }
  // 数据包是「题解数据包」：题库里自动登记的数千道 OJ 题目大部分还没有题解，只打包有题解的题目
  problems = problems.filter((p) => solutionsOf(p.id).length > 0)
  if (!problems.length) throw new Error('所选范围内没有带题解的题目')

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

    // v2：不导出任何题面字段，只保留题号 / 时间戳 / 题解
    const out = {
      ojId: p.ojId || '',
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      solutions: sols
    }
    collectAssetIds(out, assetIds)

    let base = safeFileName(p.ojId || p.id, p.id)
    let name = base
    let n = 2
    while (usedNames.has(name.toLowerCase())) name = `${base}-${n++}`
    usedNames.add(name.toLowerCase())
    zip.file(`problems/${name}.json`, JSON.stringify(out, null, 2))
  }

  let assetCount = 0
  if (include.assets) {
    for (const id of assetIds) {
      const blob = await getAssetBlob(id)
      if (!blob) continue
      const ext = (blob.type || '').includes('/') ? (blob.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '') : 'png'
      zip.file(`assets/${id}.${ext}`, blob)
      assetCount++
    }
  }

  const manifest = {
    format: PACKAGE_FORMAT,
    version: PACKAGE_VERSION,
    app: '题解工坊 · XDFOJ 题解系统',
    exportedAt: nowISO(),
    scope: opts.scope,
    counts: { problems: problems.length, solutions: solutionCount, assets: assetCount },
    include,
    note: '题面不随包导出，按题号从 XDFOJ 实时获取'
  }
  zip.file('manifest.json', JSON.stringify(manifest, null, 2))
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } })
  return { blob, manifest }
}

export async function exportPackage(opts = {}) {
  const { blob, manifest } = await buildPackage(opts)
  const filename = opts.filename || `题解包-${todayStamp()}.zip`
  if (opts.recordHistory !== false) {
    const history = readLS('studio:exportHistory', [])
    history.unshift({ at: nowISO(), filename, counts: manifest.counts, scope: opts.scope })
    writeLS('studio:exportHistory', history.slice(0, 8))
    writeLS('studio:lastPackageExport', { at: nowISO(), filename, counts: manifest.counts })
  }
  return { blob, filename, manifest }
}

const IMPORT_ASSET_MIME = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp']
])

function validateSolutionForImport(s, label) {
  const errors = []
  if (!s || typeof s !== 'object' || Array.isArray(s)) {
    errors.push(`${label} 不是有效的解法对象`)
    return errors
  }
  if (s.title != null && typeof s.title !== 'string') errors.push(`${label} 的 title 必须是字符串`)
  if (s.ideaMd != null && typeof s.ideaMd !== 'string') errors.push(`${label} 的 ideaMd 必须是字符串`)
  if (s.notes != null && typeof s.notes !== 'string') errors.push(`${label} 的 notes 必须是字符串`)
  if (s.tags != null && !Array.isArray(s.tags)) errors.push(`${label} 的 tags 必须是数组`)
  if (s.codes != null && !Array.isArray(s.codes)) errors.push(`${label} 的 codes 必须是数组`)
  if (Array.isArray(s.codes)) {
    s.codes.forEach((c, i) => {
      if (!c || typeof c !== 'object' || Array.isArray(c)) {
        errors.push(`${label} 的第 ${i + 1} 个代码块不是对象`)
        return
      }
      if (c.lang != null && typeof c.lang !== 'string') errors.push(`${label} 的第 ${i + 1} 个代码块语言必须是字符串`)
      if (c.code != null && typeof c.code !== 'string') errors.push(`${label} 的第 ${i + 1} 个代码块内容必须是字符串`)
    })
  }
  return errors
}

/**
 * 导入数据包（兼容 v1 旧包：旧包里的题面字段会被忽略，只取题号与题解）
 * 先完整解析并校验所有题目与解法，全部通过后再一次性批量写入，失败不会留下半截数据。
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
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('manifest.json 内容格式错误')
  if (manifest.format !== PACKAGE_FORMAT) throw new Error('数据包格式不匹配（需要 xdfoj-solution-package）')
  if (Number(manifest.version) > PACKAGE_VERSION) throw new Error(`数据包版本 v${manifest.version} 高于当前支持的 v${PACKAGE_VERSION}，请升级程序`)

  const problemFiles = Object.values(zip.files).filter((f) => !f.dir && /^problems\/.+\.json$/i.test(f.name))
  if (!problemFiles.length) throw new Error('数据包中没有题目文件（problems/*.json）')

  // 第一阶段：解析并校验全部题目文件（不落库、不改内存状态）
  const entries = []
  const errors = []
  for (const f of problemFiles) {
    let data
    try {
      data = JSON.parse(await f.async('string'))
    } catch {
      errors.push(`${f.name}：JSON 解析失败`)
      continue
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      errors.push(`${f.name}：题目内容不是对象`)
      continue
    }
    const ojKey = String(data.ojId || '').trim().toUpperCase()
    if (!ojKey) continue // 旧包没有题号，无法导入，忽略
    const label = `${ojKey}（${f.name}）`
    if (!Array.isArray(data.solutions)) {
      errors.push(`${label}：solutions 必须是数组`)
      continue
    }
    const solErrors = []
    data.solutions.forEach((s, i) => solErrors.push(...validateSolutionForImport(s, `${label} 第 ${i + 1} 个解法`)))
    if (solErrors.length) errors.push(...solErrors)
    entries.push({ data, ojKey, solutions: data.solutions })
  }
  if (errors.length) {
    const more = errors.length > 4 ? ` 等 ${errors.length} 处问题` : ''
    throw new Error('数据包校验失败：' + errors.slice(0, 4).join('；') + more + '。未导入任何内容')
  }
  if (!entries.length) throw new Error('数据包中没有可导入的题目（缺少题号）')

  // 图片资源：仅接受受支持的位图扩展名，由服务端再次校验真实内容与 MIME
  const assetFiles = importAssets ? Object.values(zip.files).filter((f) => !f.dir && f.name.startsWith('assets/')) : []
  const typedAssets = []
  for (const f of assetFiles) {
    const base = f.name.slice('assets/'.length)
    const m = base.match(/^([A-Za-z0-9_-]+)\.(png|jpe?g|gif|webp)$/i)
    if (!m) throw new Error(`数据包中存在不支持的图片文件：${f.name}。未导入任何内容`)
    const ext = m[2].toLowerCase()
    const mime = IMPORT_ASSET_MIME.get(ext)
    const rawBlob = await f.async('blob')
    typedAssets.push({ id: m[1], base, mime, blob: new Blob([rawBlob], { type: mime }) })
  }

  const now = nowISO()
  const cleanSol = (s, problemId, orderIdx) => {
    const copy = JSON.parse(JSON.stringify(s))
    copy.id = uid('s')
    copy.title = String(copy.title || '').trim() || '未命名解法'
    copy.problemId = problemId
    copy.orderIdx = orderIdx
    copy.createdAt = copy.createdAt || now
    copy.updatedAt = now
    copy.codes = (copy.codes || []).map((c) => ({ id: uid('code'), lang: c.lang || 'cpp', code: c.code ?? '' }))
    if (!importNotes) {
      copy.notes = ''
      copy.includeNotesInPdf = false
    }
    return copy
  }

  // 第二阶段：生成完整写入计划（仍不改本地状态）
  const summary = { added: 0, updated: 0, merged: 0, solutionsAdded: 0, assets: 0, problems: 0, skipped: 0, names: [] }
  const payload = { problemsPut: [], solutionsPut: [], solutionsDel: [] }
  const plans = []
  for (const { data, ojKey, solutions: solsIn } of entries) {
    const existing = state.problems.find((p) => String(p.ojId || '').trim().toUpperCase() === ojKey)
    if (existing && mode === 'merge') {
      const localSols = solutionsOf(existing.id)
      const titles = new Set(localSols.map((s) => (s.title || '').trim()))
      let idx = localSols.length ? Math.max(...localSols.map((s) => s.orderIdx ?? 0)) + 1 : 0
      const toAdd = []
      for (const s of solsIn) {
        const t = String(s.title || '').trim() || '未命名解法'
        if (titles.has(t)) continue
        titles.add(t)
        toAdd.push(cleanSol(s, existing.id, idx++))
      }
      const nextProblem = toAdd.length ? { ...existing, updatedAt: now } : null
      if (nextProblem) payload.problemsPut.push(JSON.parse(JSON.stringify(nextProblem)))
      if (toAdd.length) payload.solutionsPut.push(...toAdd.map((s) => JSON.parse(JSON.stringify(s))))
      plans.push({ type: 'merge', existing, toAdd, nextProblem })
      summary.merged++
      summary.solutionsAdded += toAdd.length
      summary.names.push(existing.ojId)
    } else if (existing && mode === 'overwrite') {
      const oldSols = solutionsOf(existing.id)
      const newSols = solsIn.map((s, i) => cleanSol(s, existing.id, i))
      const next = { ...existing, ojId: ojKey, updatedAt: now }
      payload.solutionsDel.push(...oldSols.map((s) => s.id))
      payload.solutionsPut.push(...newSols.map((s) => JSON.parse(JSON.stringify(s))))
      payload.problemsPut.push(JSON.parse(JSON.stringify(next)))
      plans.push({ type: 'overwrite', existing, newSols, next })
      summary.updated++
      summary.solutionsAdded += newSols.length
      summary.names.push(existing.ojId)
    } else {
      const newProblem = { id: uid('p'), ojId: ojKey, createdAt: data.createdAt || now, updatedAt: now }
      const newSols = solsIn.map((s, i) => cleanSol(s, newProblem.id, i))
      payload.problemsPut.push(JSON.parse(JSON.stringify(newProblem)))
      if (newSols.length) payload.solutionsPut.push(...newSols.map((s) => JSON.parse(JSON.stringify(s))))
      plans.push({ type: 'new', newProblem, newSols })
      summary.added++
      summary.solutionsAdded += newSols.length
      summary.names.push(newProblem.ojId)
    }
    summary.problems++
  }

  // 第三阶段：先上传图片（失败则中止，不写题目/题解），再一次性批量写入题目与题解
  const uploadedAssetIds = []
  for (const a of typedAssets) {
    await uploadAsset(a.id, a.blob, a.mime, a.base)
    uploadedAssetIds.push(a.id)
  }
  const hasWrites = payload.problemsPut.length || payload.solutionsPut.length || payload.solutionsDel.length
  if (hasWrites) await batch(payload)

  // 第四阶段：仅在批量写入成功后同步内存状态
  for (const id of uploadedAssetIds) {
    state.assetUrls[id] = assetUrl(id)
    summary.assets++
  }
  const newProblemsToPush = []
  const newSolutionsToPush = []
  for (const plan of plans) {
    if (plan.type === 'merge') {
      if (plan.nextProblem) {
        Object.assign(plan.existing, plan.nextProblem)
        newSolutionsToPush.push(...plan.toAdd)
      }
    } else if (plan.type === 'overwrite') {
      state.solutions = state.solutions.filter((s) => s.problemId !== plan.existing.id)
      newSolutionsToPush.push(...plan.newSols)
      Object.assign(plan.existing, plan.next)
    } else if (plan.type === 'new') {
      newProblemsToPush.unshift(plan.newProblem)
      newSolutionsToPush.push(...plan.newSols)
    }
  }
  if (newProblemsToPush.length) state.problems.unshift(...newProblemsToPush)
  if (newSolutionsToPush.length) state.solutions.push(...newSolutionsToPush)

  return summary
}