// 查找当前教师账号已通过题目的代码：优先团队训练上下文，再题库最近通过代码
import { stripSubmissionMeta } from './ai-reuse.mjs'

const normOjId = (v) => String(v || '').trim().toUpperCase()
const isAuthErr = (e) => e?.code === 'OJ_AUTH' || e?.statusCode === 401

function rowsOf(data) {
  if (Array.isArray(data)) return data
  if (Array.isArray(data?.records)) return data.records
  if (Array.isArray(data?.problemList?.records)) return data.problemList.records
  return []
}

export function createOjCodeFinder({ ojRequest }) {
  const trainingCache = new Map()
  const TRAINING_TTL_MS = 10 * 60 * 1000

  async function loadTrainingInfo(tid) {
    const id = Number(tid)
    if (!Number.isFinite(id) || id <= 0) return null
    const cached = trainingCache.get(id)
    if (cached && Date.now() - cached.at < TRAINING_TTL_MS) return cached.data
    try {
      const [detail, listData] = await Promise.all([
        ojRequest('/get-training-detail', { params: { tid: id } }, 12000).catch((e) => { if (isAuthErr(e)) throw e; return null }),
        ojRequest('/get-training-problem-list', { params: { tid: id } }, 12000).catch((e) => { if (isAuthErr(e)) throw e; return null })
      ])
      const rows = rowsOf(listData)
      const ojIds = new Set(rows.map((r) => normOjId(r?.problemId || r?.oj || r?.code || '')).filter(Boolean))
      const data = { gid: Number(detail?.gid) || 0, ojIds }
      trainingCache.set(id, { at: Date.now(), data })
      return data
    } catch (e) {
      if (isAuthErr(e)) throw e
      return null
    }
  }

  async function codeFromSubmission(submitId, row = null) {
    const sid = submitId ?? row?.submitId
    if (!sid) return null
    try {
      const d = await ojRequest('/get-submission-detail', { params: { submitId: sid } }, 12000)
      const sd = d?.submission || d?.record || d || {}
      if (Number(sd.status) !== 0) return null
      const code = stripSubmissionMeta(sd.code)
      if (!code.trim()) return null
      return {
        code,
        language: String(sd.language || row?.language || ''),
        submitId: String(sid),
        submitTime: String(sd.submitTime || row?.submitTime || '')
      }
    } catch (e) {
      if (isAuthErr(e)) throw e
      return null
    }
  }

  async function findTeamAccepted({ ojId, gid, tid }) {
    if (!gid) return null
    try {
      const data = await ojRequest('/get-submission-list', {
        params: {
          limit: 10,
          onlyMine: true,
          currentPage: 1,
          completeProblemID: true,
          problemID: ojId,
          contestID: 0,
          gid,
          status: 0
        }
      }, 15000)
      const row = rowsOf(data).find((r) => Number(r?.status) === 0)
      if (!row) return null
      const found = await codeFromSubmission(row.submitId, row)
      if (!found) return null
      return {
        found: true,
        source: 'training',
        sourceLabel: '团队训练',
        ...found,
        gid,
        tid: tid || null
      }
    } catch (e) {
      if (isAuthErr(e)) throw e
      return null
    }
  }

  async function isGeneralAccepted(pid) {
    if (!pid) return false
    try {
      // 不传 cid/gid 才是题库通用状态；传 0 会被 OJ 当成无此上下文，全返回 -10
      const map = await ojRequest('/get-user-problem-status', {
        method: 'POST',
        body: { pidList: [pid], isContestProblemList: false }
      }, 15000)
      const entry = map?.[String(pid)] ?? map?.[pid]
      return Number(entry?.status) === 0
    } catch (e) {
      if (isAuthErr(e)) throw e
      return false
    }
  }

  async function findBankAccepted({ ojId, pid }) {
    if (!(await isGeneralAccepted(pid))) return null
    // 题库最近通过代码（OJ 自带接口）
    try {
      const data = await ojRequest('/get-last-ac-code', { params: { pid } }, 15000)
      const code = stripSubmissionMeta(data?.code)
      if (code.trim()) {
        return {
          found: true,
          source: 'bank',
          sourceLabel: '题库',
          code,
          language: String(data?.language || ''),
          submitId: data?.submitId ? String(data.submitId) : '',
          submitTime: String(data?.submitTime || ''),
          gid: 0,
          tid: null
        }
      }
    } catch (e) {
      if (isAuthErr(e)) throw e
    }
    // 兜底：题库提交记录里取最近一次 AC
    try {
      const data = await ojRequest('/get-submission-list', {
        params: {
          limit: 10,
          onlyMine: true,
          currentPage: 1,
          completeProblemID: true,
          problemID: ojId,
          contestID: 0,
          status: 0
        }
      }, 15000)
      const row = rowsOf(data).find((r) => Number(r?.status) === 0)
      if (!row) return null
      const found = await codeFromSubmission(row.submitId, row)
      if (!found) return null
      return { found: true, source: 'bank', sourceLabel: '题库', ...found, gid: 0, tid: null }
    } catch (e) {
      if (isAuthErr(e)) throw e
      return null
    }
  }

  /**
   * 查找一道题已通过的代码。
   * @param {{ ojId: string, pid?: number, trainingId?: number|string, groupId?: number|string }} opts
   * @returns {Promise<object>} 未通过 / 找不到代码返回 { found: false }
   */
  async function findAcceptedCode({ ojId, pid, trainingId, groupId } = {}) {
    const id = normOjId(ojId)
    if (!id) return { found: false }
    let gid = Number(groupId) || 0
    const tid = Number(trainingId) || 0
    let allowTeam = !!gid
    if (tid) {
      const info = await loadTrainingInfo(tid)
      if (info) {
        if (info.gid) gid = info.gid
        if (info.ojIds.size > 0 && !info.ojIds.has(id)) allowTeam = false
        else allowTeam = !!gid
      }
      // 训练信息读取失败但带有 gid 时，按训练带入上下文继续尝试
    }
    if (allowTeam && gid) {
      const team = await findTeamAccepted({ ojId: id, gid, tid: tid || null })
      if (team) return team
    }
    const bank = await findBankAccepted({ ojId: id, pid })
    if (bank) return bank
    return { found: false }
  }

  return { findAcceptedCode }
}