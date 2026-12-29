// 题库题目状态：个人 OJ 做题状态（/get-user-problem-status）+ 团队/训练/比赛来源聚合（本地缓存）
// 数据只保存在本机硬盘 server/data/problem-sources.json，不提交仓库。
import fsp from 'node:fs/promises'
import path from 'node:path'

const PASS_PENDING = new Set([5, 6, 7, 9])
const SOURCE_TTL_MS = 6 * 3600 * 1000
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
const parseTime = (v) => {
  const t = Date.parse(String(v || ''))
  return Number.isFinite(t) ? t : null
}

function rowsOf(data) {
  if (Array.isArray(data)) return data
  if (Array.isArray(data?.records)) return data.records
  if (Array.isArray(data?.problemList?.records)) return data.problemList.records
  return []
}

async function runPool(items, limit, worker) {
  let cursor = 0
  const runners = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (true) {
      const idx = cursor++
      if (idx >= items.length) return
      await worker(items[idx], idx)
    }
  })
  await Promise.all(runners)
}

export function createOjStatus({ dataDir, ojRequest, store }) {
  const SOURCE_FILE = path.join(dataDir, 'problem-sources.json')
  let sourceCache = null
  let sourceLoaded = false
  let sourceRefreshing = false
  let pidMapCache = null
  let pidLoading = null
  let passCache = { at: 0, statuses: null }
  let passLoading = null

  async function loadSourceFile() {
    if (sourceLoaded) return sourceCache
    sourceLoaded = true
    try {
      const raw = await fsp.readFile(SOURCE_FILE, 'utf8')
      const obj = JSON.parse(raw)
      if (obj && obj.sources && typeof obj.sources === 'object') sourceCache = obj
    } catch { /* 首次没有缓存 */ }
    return sourceCache
  }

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
      const pidToOj = new Map()
      for (const it of items) {
        const ojId = normOjId(it?.ojId)
        const pid = Number(it?.pid)
        if (!ojId || !Number.isFinite(pid) || pid <= 0) continue
        ojToPid.set(ojId, pid)
        pidToOj.set(pid, ojId)
      }
      return { items, ojToPid, pidToOj }
    })().finally(() => { pidLoading = null })
    const map = await pidLoading
    pidMapCache = map
    return map
  }

  async function getPassStatuses(refresh = false) {
    if (!refresh && passCache.statuses && Date.now() - passCache.at < PASS_TTL_MS) return passCache.statuses
    if (passLoading) return passLoading
    passLoading = (async () => {
      try {
        const { ojToPid } = await ensurePidMap()
        const allIds = new Set()
        for (const p of store.getState().problems || []) {
          const k = normOjId(p.ojId)
          if (k) allIds.add(k)
        }
        for (const it of store.getCatalog().items || []) {
          const k = normOjId(it.ojId)
          if (k) allIds.add(k)
        }
        const statuses = {}
        for (const ojId of allIds) statuses[ojId] = 'todo'
        const entries = []
        for (const ojId of allIds) {
          const pid = ojToPid.get(ojId)
          if (pid) entries.push([ojId, pid])
        }
        if (entries.length) {
          const chunks = []
          for (let i = 0; i < entries.length; i += 1500) chunks.push(entries.slice(i, i + 1500))
          const maps = await Promise.all(chunks.map((chunk) =>
            ojRequest('/get-user-problem-status', {
              method: 'POST',
              body: { pidList: chunk.map((x) => x[1]), isContestProblemList: false, cid: 0, gid: 0 }
            }, 20000)
          ))
          for (let ci = 0; ci < chunks.length; ci++) {
            const map = maps[ci] || {}
            for (const [ojId, pid] of chunks[ci]) {
              const entry = map[String(pid)] ?? map[pid]
              if (entry && entry.status !== undefined && entry.status !== null) statuses[ojId] = passStateOf(entry.status)
            }
          }
        }
        passCache = { at: Date.now(), statuses }
        return statuses
      } catch (err) {
        if (passCache.statuses) return passCache.statuses
        throw err
      }
    })().finally(() => { passLoading = null })
    return passLoading
  }

  async function fetchPages(pathname, params, limit, maxPages = 12, timeoutMs = 10000) {
    const out = []
    for (let page = 1; page <= maxPages; page++) {
      const data = await ojRequest(pathname, { params: { ...params, currentPage: page, limit } }, timeoutMs)
      const rows = rowsOf(data)
      out.push(...rows)
      const total = Number(data?.total)
      if (!rows.length || rows.length < limit) break
      if (Number.isFinite(total) && out.length >= total) break
    }
    return out
  }

  async function fetchTeamProblemRows(gid) {
    const rows = await fetchPages('/group/get-problem-list', { gid }, 50, 10, 10000).catch(() => [])
    if (rows.length) return rows
    return fetchPages('/group/get-admin-problem-list', { gid }, 50, 10, 10000).catch(() => [])
  }

  function resolveOjId(row, pidToOj) {
    const direct = normOjId(row?.problemId || '')
    if (direct && /^[A-Z]/.test(direct)) return direct
    const pid = Number(row?.pid ?? row?.id)
    if (Number.isFinite(pid) && pid > 0) return pidToOj.get(pid) || ''
    return ''
  }

  async function buildSources() {
    const { pidToOj } = await ensurePidMap().catch(() => ({ pidToOj: new Map() }))
    const teamsData = await ojRequest('/get-group-list', {
      params: { currentPage: 1, limit: 100, onlyMine: 'true', auth: '', keyword: '' }
    }, 15000)
    const teams = rowsOf(teamsData)
    const flags = new Map()
    const mark = (ojId, key) => {
      const k = normOjId(ojId)
      if (!k) return
      let f = flags.get(k)
      if (!f) {
        f = { team: false, train: false, contestLive: false, contestUpcoming: false, contestEnded: false }
        flags.set(k, f)
      }
      f[key] = true
    }

    const trainingIds = new Set()
    const contests = new Map()
    await runPool(teams, 6, async (team) => {
      const gid = Number(team?.id)
      if (!gid) return
      try {
        const rows = await fetchTeamProblemRows(gid)
        for (const row of rows) {
          const ojId = resolveOjId(row, pidToOj)
          if (ojId) mark(ojId, 'team')
        }
      } catch { /* 无权限的团队题库跳过 */ }
      try {
        const trainings = await fetchPages('/group/get-training-list', { gid }, 30, 10, 10000)
        for (const tr of trainings) {
          const tid = Number(tr?.id)
          if (Number.isFinite(tid) && tid > 0) trainingIds.add(tid)
        }
      } catch { /* ignore */ }
      try {
        const list = await fetchPages('/group/get-contest-list', { gid }, 30, 10, 10000)
        for (const c of list) {
          const cid = Number(c?.id)
          if (Number.isFinite(cid) && cid > 0) contests.set(String(cid), c)
        }
      } catch { /* ignore */ }
    })

    let trainingsReadable = 0
    await runPool([...trainingIds], 8, async (tid) => {
      try {
        const data = await ojRequest('/get-training-problem-list', { params: { tid } }, 10000)
        const rows = rowsOf(data)
        if (!rows.length) return
        trainingsReadable++
        for (const row of rows) {
          const ojId = resolveOjId(row, pidToOj)
          if (ojId) mark(ojId, 'train')
        }
      } catch { /* 私有训练未解锁，跳过 */ }
    })

    const now = Date.now()
    const contestList = [...contests.values()]
    let contestMatched = 0
    await runPool(contestList, 8, async (c) => {
      try {
        const data = await ojRequest('/get-contest-problem', { params: { cid: c.id } }, 10000)
        const rows = rowsOf(data)
        if (!rows.length) return
        const start = parseTime(c.startTime)
        const end = parseTime(c.endTime)
        let state
        if (start !== null && end !== null) state = now < start ? 'upcoming' : (now <= end ? 'live' : 'ended')
        else state = Number(c.status) === 0 ? 'live' : 'ended'
        const key = state === 'live' ? 'contestLive' : state === 'upcoming' ? 'contestUpcoming' : 'contestEnded'
        for (const row of rows) {
          const ojId = resolveOjId(row, pidToOj)
          if (!ojId) continue
          mark(ojId, key)
          contestMatched++
        }
      } catch { /* ignore */ }
    })

    const sources = {}
    for (const [ojId, f] of flags) {
      const arr = []
      if (f.team) arr.push({ type: 'team' })
      if (f.train) arr.push({ type: 'train' })
      if (f.contestLive) arr.push({ type: 'contest', state: 'live' })
      else if (f.contestUpcoming) arr.push({ type: 'contest', state: 'upcoming' })
      else if (f.contestEnded) arr.push({ type: 'contest', state: 'ended' })
      if (arr.length) sources[ojId] = arr
    }
    return {
      sources,
      stats: {
        teams: teams.length,
        trainings: trainingIds.size,
        trainingsReadable,
        contests: contestList.length,
        contestMatched,
        tagged: Object.keys(sources).length
      }
    }
  }

  function startSourceRefresh() {
    if (sourceRefreshing) return
    sourceRefreshing = true
    const t0 = Date.now()
    ;(async () => {
      try {
        const built = await buildSources()
        sourceCache = {
          updatedAt: new Date().toISOString(),
          sources: built.sources,
          stats: { ...built.stats, ms: Date.now() - t0 }
        }
        await fsp.mkdir(dataDir, { recursive: true })
        const tmp = SOURCE_FILE + '.tmp'
        await fsp.writeFile(tmp, JSON.stringify(sourceCache), 'utf8')
        await fsp.rename(tmp, SOURCE_FILE)
        console.log(`[problem-status] sources updated: ${sourceCache.stats.tagged} tagged, ${sourceCache.stats.trainings} trainings (${sourceCache.stats.trainingsReadable} readable), ${sourceCache.stats.contests} contests, ${sourceCache.stats.ms}ms`)
      } catch (err) {
        console.error('[problem-status] sources refresh failed:', err?.message || err)
      } finally {
        sourceRefreshing = false
      }
    })()
  }

  async function getSourcesState() {
    const cache = await loadSourceFile()
    const updatedMs = cache?.updatedAt ? Date.parse(cache.updatedAt) : 0
    const stale = !cache || !updatedMs || Date.now() - updatedMs > SOURCE_TTL_MS
    if (stale && !sourceRefreshing) startSourceRefresh()
    return {
      cache,
      refreshing: sourceRefreshing || (stale && !cache)
    }
  }

  /** 题目状态总接口：个人是否通过 + 团队/训练/比赛来源（来源缓存异步刷新） */
  async function getProblemStatus({ refresh = false } = {}) {
    const [statuses, srcState] = await Promise.all([getPassStatuses(refresh), getSourcesState()])
    const cache = srcState.cache
    return {
      ok: true,
      fetchedAt: new Date().toISOString(),
      statuses,
      sources: cache?.sources || {},
      sourcesUpdatedAt: cache?.updatedAt || '',
      sourcesRefreshing: !!srcState.refreshing,
      sourcesStats: cache?.stats || null
    }
  }

  /** 服务启动后后台预热来源缓存（缓存过期或不存在时） */
  async function warmSources() {
    try {
      await loadSourceFile()
      const updatedMs = sourceCache?.updatedAt ? Date.parse(sourceCache.updatedAt) : 0
      if (!sourceCache || !updatedMs || Date.now() - updatedMs > SOURCE_TTL_MS) startSourceRefresh()
    } catch { /* ignore */ }
  }

  return { getProblemStatus, warmSources, ensurePidMap }
}
