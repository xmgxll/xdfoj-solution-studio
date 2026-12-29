// XDFOJ 题目语言解析、提交与判题轮询
import { normalizeOjProblemData } from './ai-settings.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 新东方 OJ 对提交频率有限制（提示“提交频率过快”）。默认每次提交间隔 20 秒，
// 所有任务共用同一队列串行提交；若仍被限流，自动递增等待后重试。
const SUBMIT_INTERVAL_MS = Math.max(0, Number(process.env.OJ_SUBMIT_INTERVAL_MS ?? 20000) || 0)
const RATE_LIMIT_WAIT_MS = Math.max(100, Number(process.env.OJ_RATE_LIMIT_WAIT_MS ?? 30000) || 30000)
const RATE_LIMIT_MAX_RETRIES = Math.max(0, Number(process.env.OJ_RATE_LIMIT_RETRIES ?? 5) || 0)
const RATE_LIMIT_RE = /提交频率过快|提交过于频繁|提交太频繁|频率过快|请稍后再尝试|操作过于频繁/
export function isRateLimitError(err) {
  return RATE_LIMIT_RE.test(String(err?.message || err || '')) || Number(err?.statusCode) === 429
}

export const STATUS_MAP = {
  '-10': { code: 'NS', label: '未提交' },
  '-5': { code: 'SNR', label: '未知结果' },
  '-4': { code: 'CA', label: '已取消' },
  '-3': { code: 'PE', label: '格式错误' },
  '-2': { code: 'CE', label: '编译错误' },
  '-1': { code: 'WA', label: '答案错误' },
  0: { code: 'AC', label: '通过' },
  1: { code: 'TLE', label: '超时' },
  2: { code: 'MLE', label: '内存超限' },
  3: { code: 'RE', label: '运行错误' },
  4: { code: 'SE', label: '系统错误' },
  5: { code: 'PENDING', label: '等待判题' },
  6: { code: 'COMPILING', label: '编译中' },
  7: { code: 'JUDGING', label: '判题中' },
  8: { code: 'PA', label: '部分通过' },
  9: { code: 'SUBMITTING', label: '提交中' },
  10: { code: 'SF', label: '提交失败' }
}
const PENDING_STATUS = new Set([5, 6, 7, 9])

export function verdictOf(status) {
  const n = Number(status)
  return STATUS_MAP[String(n)] || { code: `S${status}`, label: '未知状态' }
}

export function resolveAvailableLanguages(names = [], details = []) {
  const allow = new Set(names.map((x) => String(x)))
  const rows = (Array.isArray(details) ? details : [])
    .filter((x) => x && x.name && (!allow.size || allow.has(String(x.name))))
  const fromNames = names.map((name) => ({ name: String(name), compileCommand: '', description: '' }))
  const all = rows.length ? rows : fromNames
  const pick = (pred) => all.find(pred) || null
  const cpp14 = pick((x) => /-std=c\+\+14\b/.test(String(x.compileCommand || '')))
    || pick((x) => /c\+\+/i.test(x.name) && !/-std=c\+\+(17|20|23)\b/.test(String(x.compileCommand || '')))
    || pick((x) => /c\+\+/i.test(x.name))
  const py3 = pick((x) => /^python\s*3\b/i.test(x.name) || x.name === 'Python3')
    || pick((x) => /python.*3/i.test(x.name) && !/pypy/i.test(x.name))
    || pick((x) => /^pypy\s*3/i.test(x.name))
  return {
    cpp: cpp14 ? { key: 'cpp', name: String(cpp14.name), label: 'C++14', description: String(cpp14.description || ''), compileCommand: String(cpp14.compileCommand || '') } : null,
    python: py3 ? { key: 'python', name: String(py3.name), label: 'Python 3', description: String(py3.description || ''), compileCommand: String(py3.compileCommand || '') } : null
  }
}

export function createOjJudge({ ojRequest }) {
  let nextSubmitAt = 0
  let submitTurn = Promise.resolve()
  let submitIntervalMs = SUBMIT_INTERVAL_MS

  async function submitOnce(body) {
    let release
    const prev = submitTurn
    submitTurn = new Promise((r) => { release = r })
    await prev
    try {
      const wait = nextSubmitAt - Date.now()
      if (wait > 0) await sleep(wait)
      return await ojRequest('/submit-problem-judge', { method: 'POST', body }, 20000)
    } finally {
      nextSubmitAt = Math.max(nextSubmitAt, Date.now() + submitIntervalMs)
      release()
    }
  }

  async function submitWithRetry(body, onNotice = null) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await submitOnce(body)
      } catch (err) {
        if (!isRateLimitError(err)) throw err
        if (attempt >= RATE_LIMIT_MAX_RETRIES) {
          throw new Error(`OJ 提示提交频率过快，已自动重试 ${RATE_LIMIT_MAX_RETRIES} 次仍失败：${err?.message || err}`)
        }
        const retryNo = attempt + 1
        const waitMs = Math.min(300000, Math.max(submitIntervalMs, RATE_LIMIT_WAIT_MS * (2 ** attempt)))
        // 触发过限流后把常规提交间隔也调慢，避免后续每次都要靠重试才成功
        submitIntervalMs = Math.min(120000, Math.max(submitIntervalMs, waitMs))
        nextSubmitAt = Math.max(nextSubmitAt, Date.now() + waitMs)
        if (onNotice) onNotice({ type: 'rate_limit', attempt: retryNo, maxRetries: RATE_LIMIT_MAX_RETRIES, waitMs, message: String(err?.message || err) })
        await sleep(waitMs)
      }
    }
  }

  async function getProblem(ojId) {
    const raw = await ojRequest('/get-problem-detail', { params: { problemId: ojId } }, 15000)
    const problem = normalizeOjProblemData(raw, ojId)
    let details = []
    if (problem.id !== undefined && problem.id !== null && problem.id !== '') {
      try {
        const arr = await ojRequest('/get-problem-languages', { params: { pid: problem.id } }, 10000)
        if (Array.isArray(arr)) details = arr
      } catch { /* 保留题面里的语言列表兜底 */ }
    }
    const languages = resolveAvailableLanguages(problem.languages, details)
    return { raw, problem, languages }
  }

  async function getSubmissionSnapshot(submitId) {
    let statusEntry = null
    try {
      const map = await ojRequest('/check-submissions-status', {
        method: 'POST', body: { submitIds: [Number(submitId)], cid: 0 }
      }, 12000)
      statusEntry = map?.[String(submitId)] || map?.[submitId] || map?.records?.[0] || (map && typeof map === 'object' && !Array.isArray(map) ? map : null)
    } catch { /* 稍后重试 */ }
    return statusEntry
  }

  async function fetchDetailAndCases(submitId) {
    let detail = null
    let cases = []
    try {
      const dd = await ojRequest('/get-submission-detail', { params: { submitId } }, 12000)
      detail = dd?.submission || dd?.record || dd || null
    } catch { /* ignore */ }
    try {
      const cc = await ojRequest('/get-all-case-result', { params: { submitId } }, 12000)
      const list = cc?.judgeCaseList || cc?.caseList || cc?.list || cc?.records || (Array.isArray(cc) ? cc : [])
      cases = Array.isArray(list) ? list : []
    } catch { /* ignore */ }
    return { detail, cases }
  }

  function summarizeFailedCases(cases = []) {
    const failed = cases.filter((c) => Number(c?.status) !== 0)
    return failed.slice(0, 5).map((c, i) => {
      const v = verdictOf(c?.status)
      const idx = c?.caseId ?? c?.id ?? (i + 1)
      const extra = [c?.time ? `${c.time}ms` : '', c?.memory ? `${c.memory}KB` : ''].filter(Boolean).join(' ')
      return `测试点${idx} ${v.code}（${v.label}${extra ? ' ' + extra : ''}）`
    })
  }

  async function submitAndJudge({ ojId, language, code, timeoutMs = 90000, intervalMs = 1500, onProgress = null, onNotice = null }) {
    const sd = await submitWithRetry({
      pid: String(ojId),
      language: String(language),
      code: String(code),
      cid: 0,
      tid: 0,
      gid: null,
      isRemote: false,
      seconds: 0,
      platform: 0,
      captcha: ''
    }, onNotice)
    const submitId = sd?.submitId ?? sd?.submit_id ?? sd?.id ?? (typeof sd === 'number' ? sd : null)
    if (!submitId) throw new Error('OJ 没有返回 submitId，提交可能失败')
    const sid = String(submitId)
    const started = Date.now()
    let last = null
    let status = null
    while (Date.now() - started < timeoutMs) {
      const entry = await getSubmissionSnapshot(submitId)
      if (entry && entry.status !== undefined && entry.status !== null) {
        last = entry
        status = Number(entry.status)
        if (onProgress) {
          const v = verdictOf(status)
          onProgress({ submitId: sid, status, code: v.code, label: v.label })
        }
        if (!PENDING_STATUS.has(status)) break
      }
      await sleep(intervalMs)
    }
    if (status === null) {
      return {
        accepted: false, verdict: 'JUDGE_TIMEOUT', verdictLabel: '判题超时', status: -999,
        submitId: sid, score: 0, time: 0, memory: 0,
        detail: `等待判题超过 ${Math.round(timeoutMs / 1000)} 秒`, failedCases: [], judgedAt: new Date().toISOString()
      }
    }
    if (PENDING_STATUS.has(status)) {
      return {
        accepted: false, verdict: 'JUDGE_TIMEOUT', verdictLabel: '判题超时', status,
        submitId: sid, score: Number(last?.score || 0), time: Number(last?.time || 0), memory: Number(last?.memory || 0),
        detail: '等待判题超时，可稍后在 OJ 提交记录中查看', failedCases: [], judgedAt: new Date().toISOString()
      }
    }
    const { detail, cases } = await fetchDetailAndCases(submitId)
    const v = verdictOf(status)
    let errMsg = String(detail?.errorMessage || detail?.errorMsg || detail?.compileError || last?.errorMessage || '').trim()
    if (/does not support viewing/i.test(errMsg) || /不支持查看/.test(errMsg)) errMsg = ''
    const failedCases = summarizeFailedCases(cases)
    const accepted = status === 0
    let detailText = ''
    if (accepted) detailText = `通过，${Number(detail?.time ?? last?.time ?? 0)}ms / ${Number(detail?.memory ?? last?.memory ?? 0)}KB`
    else {
      detailText = [v.label, errMsg, failedCases.join('，')].filter(Boolean).join('；')
    }
    return {
      accepted,
      verdict: v.code,
      verdictLabel: v.label,
      status,
      submitId: sid,
      score: Number(detail?.score ?? last?.score ?? 0),
      time: Number(detail?.time ?? last?.time ?? 0),
      memory: Number(detail?.memory ?? last?.memory ?? 0),
      errorMessage: errMsg,
      failedCases,
      detail: detailText,
      judgedAt: new Date().toISOString()
    }
  }

  return { getProblem, submitAndJudge }
}