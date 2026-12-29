// AI 批量题解任务：生成 → 本地格式/风格检查 → XDFOJ 提交判题 → 修复循环 → 双语言 AC 后入库
import fsp from 'node:fs/promises'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { buildMessages, checkStyle, parseDraftText } from './ai-settings.mjs'

const nowIso = () => new Date().toISOString()
function uid(prefix) { return `${prefix}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}` }
function clone(v) { return JSON.parse(JSON.stringify(v)) }
function str(v) { return String(v ?? '').trim() }

const POLL_INTERVAL_MS = Number(process.env.OJ_POLL_INTERVAL_MS || 1500)
const JUDGE_TIMEOUT_MS = Number(process.env.OJ_JUDGE_TIMEOUT_MS || 90000)

export function createAiBatch({ dataDir, settings, judge, store }) {
  const tasksFile = path.join(dataDir, 'ai-tasks.json')
  let tasks = []
  const running = new Map()
  let writeChain = Promise.resolve()
  let loaded = false

  async function load() {
    if (loaded) return
    try {
      const raw = JSON.parse(await fsp.readFile(tasksFile, 'utf8'))
      tasks = Array.isArray(raw?.tasks) ? raw.tasks : []
    } catch { tasks = [] }
    // 服务重启后，正在执行的任务转为暂停，未完成的当前题回队列
    let changed = false
    for (const t of tasks) {
      if (t.status === 'running') { t.status = 'paused'; t.pauseRequested = false; changed = true }
      for (const it of t.items || []) {
        if (['generating', 'submitting', 'fixing'].includes(it.status)) {
          it.status = 'queued'
          it.error = ''
          changed = true
        }
      }
    }
    loaded = true
    if (changed) await persist()
  }
  function persist() {
    writeChain = writeChain.then(async () => {
      await fsp.mkdir(dataDir, { recursive: true })
      const tmp = tasksFile + '.tmp'
      await fsp.writeFile(tmp, JSON.stringify({ tasks }, null, 2), 'utf8')
      await fsp.rename(tmp, tasksFile)
    }).catch(async () => {
      await fsp.mkdir(dataDir, { recursive: true })
      await fsp.writeFile(tasksFile, JSON.stringify({ tasks }, null, 2), 'utf8')
    })
    return writeChain
  }

  function appendLog(item, msg) {
    if (!Array.isArray(item.logs)) item.logs = []
    item.logs.push({ at: nowIso(), msg: String(msg).slice(0, 500) })
    if (item.logs.length > 80) item.logs = item.logs.slice(-80)
    item.updatedAt = nowIso()
  }
  function findTask(id) {
    const t = tasks.find((x) => x.id === id)
    if (!t) throw Object.assign(new Error('任务不存在'), { statusCode: 404 })
    return t
  }
  function publicTask(task) { return clone(task) }

  function feedbackText(verification, languages) {
    const lines = []
    for (const l of languages) {
      const v = verification?.[l]
      if (!v || v.accepted) continue
      const name = l === 'cpp' ? 'C++14' : 'Python 3'
      const parts = [`${name}：${v.verdict}（${v.verdictLabel || '未通过'}）`]
      if (v.errorMessage) parts.push(`错误信息：${v.errorMessage}`)
      if (v.failedCases?.length) parts.push(`失败情况：${v.failedCases.join('，')}`)
      if (v.detail && !v.errorMessage) parts.push(v.detail)
      lines.push(parts.join('；'))
    }
    return lines.join('\n').slice(0, 1500)
  }
  function setAllVerification(verification, languages) {
    return Object.fromEntries(languages.map((l) => [l, verification?.[l]?.accepted ? true : false]))
  }

  async function generateDraftWithRetry(task, problem, style, repair, languages) {
    let messages = buildMessages({ problem, style, languages, repair, extraPrompt: task.extraPrompt || '' })
    let lastErr = null
    for (let attempt = 0; attempt < 2; attempt++) {
      const { text, provider } = await settings.callWithFallback(task.providerMode, messages)
      try {
        const draft = parseDraftText(text, languages)
        return { draft, provider, raw: text }
      } catch (e) {
        lastErr = e
        messages = [
          ...messages,
          { role: 'assistant', content: String(text).slice(0, 4000) },
          { role: 'user', content: `上一次输出无法解析为合法题解 JSON：${e.message}。请严格只输出完整 JSON 对象，不要代码围栏和解释，并确保 codes 中包含 ${languages.join('、')} 的完整代码。` }
        ]
      }
    }
    throw lastErr || new Error('AI 输出解析失败')
  }

  function langLabel(l) { return l === 'cpp' ? 'C++14' : l === 'python' ? 'Python 3' : String(l) }

  async function adoptItem(task, item) {
    if (!item.draft) throw new Error('还没有生成的题解草稿')
    for (const l of task.languages) {
      const v = item.verification?.[l]
      if (!v?.accepted && !v?.skipped) throw new Error('需要要求的语言都通过 OJ 判题（或已跳过不支持的语言）后才能写入题解库')
    }
    const state = store.getState()
    const siblings = state.solutions.filter((s) => s.problemId === item.problemId)
    const orderIdx = siblings.length ? Math.max(...siblings.map((s) => Number(s.orderIdx) || 0)) + 1 : 0
    const ts = nowIso()
    const solution = {
      id: 's-' + randomBytes(8).toString('hex'),
      problemId: item.problemId,
      orderIdx,
      title: item.draft.title || `${item.ojId} 题解`,
      tags: Array.isArray(item.draft.tags) ? item.draft.tags : [],
      ideaMd: item.draft.ideaMd || '',
      timeComplexity: item.draft.timeComplexity || '',
      spaceComplexity: item.draft.spaceComplexity || '',
      codes: (item.draft.codes || []).map((c) => ({
        id: 'code-' + randomBytes(8).toString('hex'),
        lang: c.lang,
        code: c.code
      })),
      notes: item.draft.notes || '',
      includeNotesInPdf: false,
      createdAt: ts,
      updatedAt: ts
    }
    await store.batch({ solutionsPut: [solution] })
    const skipped = task.languages.filter((l) => item.verification?.[l]?.skipped).map(langLabel)
    item.adoptedSolutionId = solution.id
    item.status = 'adopted'
    item.updatedAt = ts
    appendLog(item, `判题通过${skipped.length ? `（${skipped.join('、')} 已跳过）` : ''}，已写入题解库（${solution.id}）`)
    return solution
  }

  async function processItem(task, item) {
    const ts = nowIso()
    item.attempts = 0
    item.error = ''
    item.status = 'generating'
    item.updatedAt = ts
    appendLog(item, `开始处理 ${item.ojId}`)
    await persist()

    try {
      const { styles } = await settings.loadRaw()
      const style = styles.find((s) => s.id === task.styleId) || styles[0]
      const probInfo = await judge.getProblem(item.ojId)
      if (probInfo.problem.title) item.title = item.title || probInfo.problem.title
      const targetLanguages = task.languages.filter((l) => probInfo.languages[l])
      const skippedLanguages = task.languages.filter((l) => !probInfo.languages[l])
      if (!targetLanguages.length) {
        const avail = Object.values(probInfo.languages).filter(Boolean).map((x) => x.name)
        const names = task.languages.map(langLabel).join('、')
        throw new Error(`该题 OJ 没有 ${names}${avail.length ? '（可用：' + avail.join('、') + '）' : '（未获取到可用语言）'}`)
      }
      const skippedVerification = {}
      for (const l of skippedLanguages) {
        skippedVerification[l] = {
          accepted: true,
          skipped: true,
          verdict: 'SKIP',
          verdictLabel: `跳过（OJ 不支持 ${langLabel(l)}）`,
          detail: `本题 OJ 没有 ${langLabel(l)}，已跳过该语言`
        }
        appendLog(item, `本题 OJ 没有 ${langLabel(l)}，跳过 ${langLabel(l)} 提交`)
      }

      const maxRounds = 1 + Math.max(0, Number(task.maxFixAttempts) || 0)
      let draft = null
      let lastProvider = ''
      let verification = { ...skippedVerification }
      item.verification = { ...skippedVerification }
      item.styleWarnings = []

      for (let round = 0; round < maxRounds; round++) {
        item.attempts = round + 1
        item.status = round === 0 ? 'generating' : 'fixing'
        item.updatedAt = nowIso()
        await persist()

        const repair = round === 0 ? null : {
          verification,
          feedback: feedbackText(verification, targetLanguages),
          draft
        }
        const { draft: generated, provider } = await generateDraftWithRetry(task, probInfo.problem, style, repair, targetLanguages)
        lastProvider = `${provider.name}${provider.model ? ' · ' + provider.model : (provider.command ? ' · ' + provider.command : '')}`
        // 已通过的语言强制保留上一轮代码
        const nextCodes = generated.codes.map((c) => {
          if (verification?.[c.lang]?.accepted) {
            const prev = (draft?.codes || []).find((x) => x.lang === c.lang)
            if (prev) return { ...c, code: prev.code }
          }
          return c
        })
        draft = { ...generated, codes: nextCodes }
        item.draft = draft
        item.providerUsed = lastProvider
        item.styleWarnings = checkStyle(draft, targetLanguages)
        if (item.styleWarnings.length) appendLog(item, '风格检查提示：' + item.styleWarnings.join('；'))
        else appendLog(item, `AI 已生成第 ${round + 1} 版题解（${lastProvider}）`)
        await persist()

        let fatalJudge = false
        for (const lang of targetLanguages) {
          if (verification?.[lang]?.accepted) continue
          const langCfg = probInfo.languages[lang]
          const codeObj = draft.codes.find((c) => c.lang === lang)
          if (!codeObj?.code) {
            verification[lang] = { accepted: false, verdict: 'EMPTY', verdictLabel: '代码为空', detail: 'AI 未生成代码' }
            continue
          }
          item.status = 'submitting'
          item.updatedAt = nowIso()
          appendLog(item, `提交 ${item.ojId} ${langCfg.label}（${langCfg.name}）`)
          await persist()
          const result = await judge.submitAndJudge({
            ojId: item.ojId,
            language: langCfg.name,
            code: codeObj.code,
            timeoutMs: JUDGE_TIMEOUT_MS,
            intervalMs: POLL_INTERVAL_MS,
            onNotice: (n) => {
              if (n?.type !== 'rate_limit') return
              appendLog(item, `OJ 提示提交频率过快，等待 ${Math.ceil(n.waitMs / 1000)} 秒后重试（第 ${n.attempt}/${n.maxRetries} 次）`)
              item.updatedAt = nowIso()
              persist()
            },
            onProgress: (p) => {
              const prev = item.verification?.[lang] || {}
              item.verification = {
                ...(item.verification || {}),
                [lang]: {
                  ...prev,
                  submitting: true,
                  submitId: p.submitId,
                  verdict: p.code,
                  verdictLabel: p.label,
                  status: p.status
                }
              }
            }
          })
          result.languageName = langCfg.name
          result.languageLabel = langCfg.label
          if (result.verdict === 'JUDGE_TIMEOUT') {
            fatalJudge = true
          }
          verification = { ...(verification || {}), [lang]: result }
          item.verification = { ...(item.verification || {}), [lang]: result }
          appendLog(item, `${langCfg.label} 判题结果：${result.verdict}（${result.verdictLabel}）${result.submitId ? ' · 提交 #' + result.submitId : ''}`)
          await persist()
          if (fatalJudge) break
        }
        if (fatalJudge) {
          const msg = feedbackText(verification, targetLanguages) || 'OJ 判题超时'
          throw new Error(`判题超时：${msg}`)
        }

        const allAccepted = task.languages.every((l) => verification?.[l]?.accepted || verification?.[l]?.skipped)
        if (allAccepted) {
          item.status = 'accepted'
          item.updatedAt = nowIso()
          await persist()
          if (task.autoAdopt) {
            await adoptItem(task, item)
            await persist()
          } else {
            item.status = 'verified'
            item.updatedAt = nowIso()
            appendLog(item, '两语言 AC，等待手动写入题解库')
            await persist()
          }
          return
        }
        if (round < maxRounds - 1) {
          appendLog(item, `判题未全部通过，进入第 ${round + 1} 次修复`)
        }
      }

      item.status = 'failed'
      item.error = `判题未全部通过：${feedbackText(verification, targetLanguages).replace(/\n/g, '；')}`.slice(0, 1000)
      item.updatedAt = nowIso()
      appendLog(item, item.error)
      await persist()
    } catch (e) {
      item.status = 'failed'
      item.error = String(e?.message || e)
      item.updatedAt = nowIso()
      appendLog(item, '处理失败：' + item.error)
      await persist()
    }
  }

  async function worker(taskId) {
    const task = tasks.find((t) => t.id === taskId)
    if (!task) return
    task.status = 'running'
    task.pauseRequested = false
    task.updatedAt = nowIso()
    await persist()
    try {
      while (true) {
        if (task.cancelRequested) {
          for (const it of task.items) if (it.status === 'queued') it.status = 'cancelled'
          task.status = 'cancelled'
          task.updatedAt = nowIso()
          await persist()
          break
        }
        if (task.pauseRequested) {
          task.status = 'paused'
          task.updatedAt = nowIso()
          await persist()
          break
        }
        task.pauseRequested = false
        const item = task.items.find((it) => it.status === 'queued')
        if (!item) {
          task.status = 'done'
          task.updatedAt = nowIso()
          await persist()
          break
        }
        await processItem(task, item)
        task.updatedAt = nowIso()
        await persist()
      }
    } catch (e) {
      task.status = 'paused'
      task.error = String(e?.message || e)
      task.updatedAt = nowIso()
      await persist()
    } finally {
      running.delete(taskId)
    }
  }

  function startTask(taskId) {
    if (running.has(taskId)) return
    const p = worker(taskId).catch(() => {})
    running.set(taskId, p)
  }

  async function createTask({ problemIds = [], styleId = '', providerMode = 'auto', languages = ['cpp', 'python'], maxFixAttempts = 2, autoAdopt = true, extraPrompt = '' } = {}) {
    await load()
    const ids = [...new Set((Array.isArray(problemIds) ? problemIds : []).map(String).filter(Boolean))]
    if (!ids.length) throw Object.assign(new Error('先选择题号'), { statusCode: 400 })
    const langs = (Array.isArray(languages) ? languages : []).filter((l) => l === 'cpp' || l === 'python')
    if (!langs.length) throw Object.assign(new Error('至少选择一种语言'), { statusCode: 400 })
    const promptText = String(extraPrompt ?? '').trim().slice(0, 2000)
    const raw = await settings.loadRaw()
    const style = raw.styles.find((s) => s.id === styleId) || raw.styles[0]
    if (!style) throw Object.assign(new Error('没有可用的风格模板'), { statusCode: 400 })
    await settings.providersFor(providerMode) // 未配置可用通道时提前报错
    const state = store.getState()
    const items = []
    for (const id of ids) {
      const prob = state.problems.find((p) => p.id === id)
      if (!prob) throw Object.assign(new Error(`本地题库中找不到题目：${id}`), { statusCode: 400 })
      const ojId = str(prob.ojId).toUpperCase()
      if (!ojId) throw Object.assign(new Error('所选题目缺少 OJ 题号'), { statusCode: 400 })
      const existing = state.solutions.filter((s) => s.problemId === id).length
      items.push({
        id: uid('item'),
        problemId: id,
        ojId,
        title: '',
        status: 'queued',
        attempts: 0,
        providerUsed: '',
        draft: null,
        styleWarnings: [],
        verification: {},
        error: '',
        adoptedSolutionId: '',
        existingSolutionCount: existing,
        logs: [],
        createdAt: nowIso(),
        updatedAt: nowIso()
      })
    }
    const task = {
      id: uid('task'),
      createdAt: nowIso(),
      updatedAt: nowIso(),
      status: 'queued',
      styleId: style.id,
      styleName: style.name,
      providerMode,
      languages: langs,
      maxFixAttempts: Math.min(3, Math.max(0, Number(maxFixAttempts) || 0)),
      autoAdopt: autoAdopt !== false,
      extraPrompt: promptText,
      pauseRequested: false,
      cancelRequested: false,
      items
    }
    tasks.push(task)
    await persist()
    startTask(task.id)
    return publicTask(task)
  }

  async function listTasks() {
    await load()
    return tasks.map(publicTask)
  }

  async function getTask(id) {
    await load()
    return publicTask(findTask(id))
  }

  async function pauseTask(id) {
    await load()
    const task = findTask(id)
    task.pauseRequested = true
    if (!running.has(id)) task.status = 'paused'
    task.updatedAt = nowIso()
    await persist()
    return publicTask(task)
  }

  async function resumeTask(id) {
    await load()
    const task = findTask(id)
    if (task.status === 'cancelled') throw Object.assign(new Error('任务已取消'), { statusCode: 400 })
    task.pauseRequested = false
    task.cancelRequested = false
    task.status = 'running'
    task.updatedAt = nowIso()
    await persist()
    startTask(id)
    return publicTask(task)
  }

  async function cancelTask(id) {
    await load()
    const task = findTask(id)
    task.cancelRequested = true
    task.pauseRequested = false
    if (!running.has(id)) {
      for (const it of task.items) if (it.status === 'queued') it.status = 'cancelled'
      task.status = 'cancelled'
      task.updatedAt = nowIso()
      await persist()
    }
    return publicTask(task)
  }

  async function retryItem(taskId, itemId) {
    await load()
    const task = findTask(taskId)
    const item = task.items.find((x) => x.id === itemId)
    if (!item) throw Object.assign(new Error('任务项不存在'), { statusCode: 404 })
    if (['generating', 'submitting', 'fixing'].includes(item.status)) throw Object.assign(new Error('该题正在处理中'), { statusCode: 400 })
    Object.assign(item, {
      status: 'queued', attempts: 0, error: '', draft: null, styleWarnings: [],
      verification: {}, adoptedSolutionId: '', updatedAt: nowIso()
    })
    appendLog(item, '手动重试该题')
    task.cancelRequested = false
    task.pauseRequested = false
    task.status = 'running'
    task.updatedAt = nowIso()
    await persist()
    startTask(taskId)
    return publicTask(task)
  }

  async function adoptManual(taskId, itemId) {
    await load()
    const task = findTask(taskId)
    const item = task.items.find((x) => x.id === itemId)
    if (!item) throw Object.assign(new Error('任务项不存在'), { statusCode: 404 })
    if (item.adoptedSolutionId) return publicTask(task)
    await adoptItem(task, item)
    task.updatedAt = nowIso()
    await persist()
    return publicTask(task)
  }

  async function deleteTask(id) {
    await load()
    const idx = tasks.findIndex((x) => x.id === id)
    if (idx < 0) throw Object.assign(new Error('任务不存在'), { statusCode: 404 })
    const task = tasks[idx]
    task.cancelRequested = true
    if (running.has(id)) {
      throw Object.assign(new Error('任务运行中，先暂停或等当前题结束'), { statusCode: 400 })
    }
    tasks.splice(idx, 1)
    await persist()
    return { ok: true }
  }

  return { load, createTask, listTasks, getTask, pauseTask, resumeTask, cancelTask, retryItem, adoptManual, deleteTask }
}