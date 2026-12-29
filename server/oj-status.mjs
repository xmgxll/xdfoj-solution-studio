// 题库 / 团队训练题目状态：当前教师 OJ 账号的做题状态（已通过 / 未通过 / 判题中 / 未做）
const PASS_PENDING = new Set([5, 6, 7, 9])
const PASS_TTL_MS = 30 * 1000

export function passStateOf(status) {
  if (status === null || status === undefined || status === '') return 'todo'
  const n = Number(status)
  if (!Number.isFinite(n)) return 'todo'
  if (n === 0) return 'ac'
  if (n === -10) return 'todo'
  if (PASS_PENDING.has(n)) return 'judging'
  return 'fail'
}

const normOjId = (v) => String(v || '').trim().toUpperCase()

function rowsOf(data) {
  if (Array.isArray(data)) return data
  if (Array.isArray(data?.records)) return data.records
  if (Array.isArray(data?.problemList?.records)) return data.problemList.records
  return []
}

export function createOjStatus({ ojRequest, store }) {
  let pidMapCache = null
  let pidLoading = null
  let passCache = { at: 0, statuses: null }
  let passLoading = null

  async function fetchAllProblemPids() {
    const LIMIT = 500
    const first = await ojRequest('/get-problem-list', { params: { currentPage: 1, limit: LIMIT } }, 20000)
    const firstRows = rowsOf(first)
    const total = Number(first?.total) || firstRows.length
    const pages = Math.max(1, Math.ceil(total / LIMIT), Number(first?.pages) || 1)
    const byPage = new Map([[1, firstRows]])
    let next = 2
    const worker = async () => {
      while (true) {
        const p = next++
        if (p > pages) return
        const r = await ojRequest('/get-problem-list', { params: { currentPage: p, limit: LIMIT } }, 20000)
        byPage.set(p, rowsOf(r))
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, Math.max(1, pages - 1)) }, () => worker()))
    const out = []
    const seen = new Set()
    for (let p = 1; p <= pages; p++) {
      for (const r of byPage.get(p) || []) {
        const ojId = normOjId(r?.problemId || r?.oj || r?.code || '')
        const pid = Number(r?.pid ?? r?.id)
        if (!ojId || seen.has(ojId) || !Number.isFinite(pid) || pid <= 0) continue
        seen.add(ojId)
        out.push({ ojId, pid })
      }
    }
    return out
  }

  /** 题目目录补全内部 pid（OJ 个人状态接口只认内部数字 pid） */
  async function ensurePidMap() {
    if (pidMapCache) return pidMapCache
    if (pidLoading) return pidLoading
    pidLoading = (async () => {
      const cat = store.getCatalog()
      let items = Array.isArray(cat.items) ? cat.items : []
      const missing = items.some((it) => it && it.ojId && (it.pid === undefined || it.pid === null || it.pid === ''))
      if (!items.length || missing) {
        try {
          const fetched = await fetchAllProblemPids()
          const byOj = new Map(fetched.map((x) => [x.ojId, x.pid]))
          if (items.length) {
            let changed = false
            items = items.map((it) => {
              if (it.pid !== undefined && it.pid !== null && it.pid !== '') return it
              const pid = byOj.get(normOjId(it.ojId))
              if (pid) { changed = true; return { ...it, pid } }
              return it
            })
            if (changed) await store.saveCatalog({ ...cat, items })
          } else {
            items = fetched.map((x) => ({ ojId: x.ojId, pid: x.pid, title: '', difficulty: '', tags: [], ac: null, submitCount: null }))
          }
        } catch (err) {
          if (!items.length) throw err
          console.warn('[problem-status] 补全题目 pid 失败：' + (err?.message || err))
        }
      }
      const ojToPid = new Map()
      for (const it of items) {
        const ojId = normOjId(it?.ojId)
        const pid = Number(it?.pid)
        if (!ojId || !Number.isFinite(pid) || pid <= 0) continue
        ojToPid.set(ojId, pid)
      }
      return { items, ojToPid }
    })().finally(() => { pidLoading = null })
    const map = await pidLoading
    pidMapCache = map
    return map
  }

  function allKnownOjIds() {
    const ids = new Set()
    for (const p of store.getState().problems || []) {
      const k = normOjId(p.ojId)
      if (k) ids.add(k)
    }
    for (const it of store.getCatalog().items || []) {
      const k = normOjId(it.ojId)
      if (k) ids.add(k)
    }
    return ids
  }

  async function requestStatuses(ids, gid) {
    const { ojToPid } = await ensurePidMap()
    const statuses = {}
    for (const ojId of ids) statuses[ojId] = 'todo'
    const entries = []
    for (const ojId of ids) {
      const pid = ojToPid.get(ojId)
      if (pid) entries.push([ojId, pid])
    }
    if (!entries.length) return statuses
    const chunks = []
    for (let i = 0; i < entries.length; i += 1500) chunks.push(entries.slice(i, i + 1500))
    const maps = await Promise.all(chunks.map((chunk) => {
      const body = { pidList: chunk.map((x) => x[1]), isContestProblemList: false }
      // 不传 cid/gid 表示题库通用状态；传 gid 表示该团队训练上下文内的状态
      if (gid > 0) body.gid = gid
      return ojRequest('/get-user-problem-status', { method: 'POST', body }, 20000)
    }))
    for (let ci = 0; ci < chunks.length; ci++) {
      const map = maps[ci] || {}
      for (const [ojId, pid] of chunks[ci]) {
        const entry = map[String(pid)] ?? map[pid]
        if (entry && entry.status !== undefined && entry.status !== null) statuses[ojId] = passStateOf(entry.status)
      }
    }
    return statuses
  }

  /**
   * 读取个人做题状态。
   * - 不传 gid：题库通用状态（30 秒缓存）
   * - 传 gid：团队训练上下文状态
   * - 传 ojIds：只查这些题号，降低响应大小
   */
  async function getProblemStatus({ refresh = false, gid = 0, ojIds = null } = {}) {
    const gidNum = Number(gid) > 0 ? Number(gid) : 0
    const subset = Array.isArray(ojIds) && ojIds.length
      ? new Set(ojIds.map(normOjId).filter(Boolean))
      : null
    const useCache = !gidNum && !subset
    if (useCache && !refresh && passCache.statuses && Date.now() - passCache.at < PASS_TTL_MS) {
      return { ok: true, fetchedAt: new Date(passCache.at).toISOString(), statuses: passCache.statuses }
    }
    if (useCache && passLoading) return passLoading

    const run = (async () => {
      try {
        const statuses = await requestStatuses(subset || allKnownOjIds(), gidNum)
        if (useCache) passCache = { at: Date.now(), statuses }
        return { ok: true, fetchedAt: new Date().toISOString(), statuses }
      } catch (err) {
        if (useCache && passCache.statuses) {
          return { ok: true, fetchedAt: new Date(passCache.at).toISOString(), statuses: passCache.statuses, stale: true }
        }
        throw err
      }
    })()
    if (!useCache) return run
    passLoading = run.finally(() => { passLoading = null })
    return passLoading
  }

  return { getProblemStatus, ensurePidMap }
}