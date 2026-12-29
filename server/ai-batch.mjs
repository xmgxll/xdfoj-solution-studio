// AI 批量题解任务：生成 → 本地格式/风格检查 → XDFOJ 提交判题 → 修复循环 → 双语言 AC 后入库
import fsp from 'node:fs/promises'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { buildMessages, checkStyle, parseDraftText } from './ai-settings.mjs'
import { checkReusedCode, stripSubmissionMeta } from './ai-reuse.mjs'

const nowIso = () => new Date().toISOString()
function uid(prefix) { return `${prefix}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}` }
function clone(v) { return JSON.parse(JSON.stringify(v)) }
function str(v) { return String(v ?? '').trim() }

const POLL_INTERVAL_MS = Number(process.env.OJ_POLL_INTERVAL_MS || 1500)
const JUDGE_TIMEOUT_MS = Number(process.env.OJ_JUDGE_TIMEOUT_MS || 90000)

export function createAiBatch({ dataDir, settings, judge, store, codeFinder = null }) {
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
        // 历史任务里复用代码末尾的提交信息注释一并清掉
        const langKey = it.acceptedCodeSource?.languageKey
        if (langKey && Array.isArray(it.draft?.codes)) {
          const codeObj = it.draft.codes.find((c) => c.lang === langKey)
          if (codeObj?.code) {
            const clean = stripSubmissionMeta(codeObj.code)
            if (clean !== codeObj.code) { codeObj.code = clean; changed = true }
          }
        }
      }
      if (t.aiConversation && typeof t.aiConversation === 'object') {
        if (!t.aiConversation.sessions || typeof t.aiConversation.sessions !== 'object') t.aiConversation.sessions = {}
        if (!Array.isArray(t.aiConversation.events)) t.aiConversation.events = []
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

  function ensureConversation(task) {
    if (!task.aiConversation || typeof task.aiConversation !== 'object') {
      task.aiConversation = {
        enabled: true,
        providerId: '',
        providerName: '',
        shared: true,
        sessions: {},
        events: [],
        createdAt: nowIso(),
        updatedAt: nowIso()
      }
    }
    const c = task.aiConversation
    if (!c.sessions || typeof c.sessions !== 'object') c.sessions = {}
    if (!Array.isArray(c.events)) c.events = []
    c.enabled = true
    c.taskId = task.id
    return c
  }

  function recordConversationResult(task, item, result) {
    if (!result?.provider || !result.shared) return
    const c = ensureConversation(task)
    const name = result.provider.name || result.provider.id || 'AI 通道'
    let msg = ''
    if (result.recreated) {
      msg = `原对话已失效，已在 ${name} 新开对话`
    } else if (result.switched) {
      msg = result.created || result.recreated
        ? `已切换通道为 ${name}，新开对话`
        : `已切换通道为 ${name}，继续使用该通道对话`
    } else if (result.created) {
      msg = `已在 ${name} 开启共用对话`
    } else if (!c.events.length) {
      msg = `继续使用 ${name} 对话`
    }
    if (!msg) return
    const at = nowIso()
    c.events.push({ at, msg: msg.slice(0, 300) })
    if (c.events.length > 50) c.events = c.events.slice(-50)
    c.updatedAt = at
    if (item) appendLog(item, msg)
  }

  async function cleanupConversationFiles(taskId) {
    const dir = path.join(dataDir, 'ai-sessions')
    const prefix = String(taskId || '') + '__'
    try {
      const files = await fsp.readdir(dir)
      await Promise.all(files.filter((f) => f.startsWith(prefix)).map((f) => fsp.unlink(path.join(dir, f)).catch(() => {})))
    } catch { /* 没有会话文件时忽略 */ }
  }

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

  function ojLangKey(name) {
    const s = String(name || '').toLowerCase()
    if (s.includes('c++') || s.includes('cpp') || s.includes('g++')) return 'cpp'
    if (s.includes('python') || s.includes('pypy')) return 'python'
    return ''
  }

  async function generateDraftWithRetry(task, item, problem, style, repair, languages, { prefillCodes = {}, acceptedCode = null, validateAccepted = false } = {}) {
    let messages = buildMessages({ problem, style, languages, repair, extraPrompt: task.extraPrompt || '', acceptedCode })
    let lastErr = null
    const maxAttempts = validateAccepted && acceptedCode?.matchedLang ? 3 : 2
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const conversation = ensureConversation(task)
      const callResult = await settings.callWithFallback(task.providerMode, messages, { conversation })
      recordConversationResult(task, item, callResult)
      const { text, provider } = callResult
      try {
        const draft = parseDraftText(text, languages, prefillCodes)
        if (validateAccepted && acceptedCode?.matchedLang) {
          const m = acceptedCode.matchedLang
          const codeObj = draft.codes.find((c) => c.lang === m)
          const check = checkReusedCode(acceptedCode.code, codeObj?.code || '', m)
          if (!check.ok) {
            lastErr = new Error('复用代码不符合要求：' + check.reason)
            messages = [
              ...messages,
              { role: 'assistant', content: String(text).slice(0, 4000) },
              { role: 'user', content: `上一次输出里的 ${langLabel(m)} 复用代码不符合要求：${check.reason}。请保持已通过代码的语句、结构和逻辑完全不变，只按注释规范在代码行尾补充中文注释，不要保留或新增任何提交信息注释，也不要改动其他代码内容。重新只输出完整合法 JSON。` }
            ]
            continue
          }
          if (codeObj && codeObj.code !== check.code) codeObj.code = check.code
        }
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
        code: stripSubmissionMeta(c.code)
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
    item.acceptedCodeSource = null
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

      const fixedCodes = {}
      const reusedCodes = {}
      let acceptedCode = null
      if (codeFinder?.findAcceptedCode) {
        try {
          const found = await codeFinder.findAcceptedCode({
            ojId: item.ojId,
            pid: probInfo.problem.id,
            trainingId: task.trainingId || 0,
            groupId: task.groupId || 0
          })
          if (found?.found && found.code) {
            const cleanReuseCode = stripSubmissionMeta(found.code)
            if (cleanReuseCode.trim()) {
              const key = ojLangKey(found.language)
              const matched = key && probInfo.languages[key] && targetLanguages.includes(key) ? key : ''
              const sourceLabel = found.sourceLabel || (found.source === 'training' ? '团队训练' : '题库')
              acceptedCode = {
                source: found.source,
                sourceLabel,
                code: cleanReuseCode,
                language: found.language || '',
                submitId: found.submitId || '',
                submitTime: found.submitTime || '',
                gid: found.gid || 0,
                tid: found.tid || null,
                matchedLang: matched
              }
              item.acceptedCodeSource = {
                source: acceptedCode.source,
                sourceLabel,
                submitId: acceptedCode.submitId,
                language: acceptedCode.language,
                languageKey: matched,
                submitTime: acceptedCode.submitTime,
                gid: acceptedCode.gid || null,
                tid: acceptedCode.tid || null
              }
              appendLog(item, `找到已通过代码：${sourceLabel}${acceptedCode.submitId ? ' · 提交 #' + acceptedCode.submitId : ''}（${acceptedCode.language || '未知语言'}）${matched ? '，复用 ' + langLabel(matched) + ' 代码' : '，作为参考'}`)
              if (matched) fixedCodes[matched] = cleanReuseCode
            }
          }
        } catch (e) {
          appendLog(item, '查找已通过代码失败：' + (e?.message || e))
        }
      }

      const maxRounds = 1 + Math.max(0, Number(task.maxFixAttempts) || 0)
      let draft = null
      let lastProvider = ''
      let verification = { ...skippedVerification }
      if (acceptedCode?.matchedLang) {
        const m = acceptedCode.matchedLang
        verification[m] = {
          accepted: true,
          reused: true,
          verdict: 'AC',
          verdictLabel: `已通过（${acceptedCode.sourceLabel}）`,
          detail: `复用${acceptedCode.sourceLabel}提交${acceptedCode.submitId ? ' #' + acceptedCode.submitId : ''}的通过代码`,
          source: acceptedCode.source,
          sourceLabel: acceptedCode.sourceLabel,
          submitId: acceptedCode.submitId,
          languageName: acceptedCode.language,
          languageLabel: langLabel(m),
          time: 0,
          memory: 0,
          judgedAt: nowIso()
        }
      }
      item.verification = { ...verification }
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
        const frozenLang = acceptedCode?.matchedLang || ''
        const roundAccepted = acceptedCode
          ? { ...acceptedCode, code: (frozenLang && reusedCodes[frozenLang]) || acceptedCode.code }
          : null
        const roundPrefill = { ...fixedCodes, ...reusedCodes }
        const { draft: generated, provider } = await generateDraftWithRetry(task, item, probInfo.problem, style, repair, targetLanguages, {
          prefillCodes: roundPrefill,
          acceptedCode: roundAccepted,
          validateAccepted: !!frozenLang && !reusedCodes[frozenLang]
        })
        lastProvider = `${provider.name}${provider.model ? ' · ' + provider.model : (provider.command ? ' · ' + provider.command : '')}`
        if (frozenLang && !reusedCodes[frozenLang]) {
          const commented = generated.codes.find((c) => c.lang === frozenLang)?.code
          if (commented) {
            reusedCodes[frozenLang] = commented
            appendLog(item, `已复用${acceptedCode.sourceLabel}通过代码并补充中文注释`)
          }
        }
        // 已通过的语言保留校验通过的带注释复用代码；后续修复轮也固定不变
        const nextCodes = generated.codes.map((c) => {
          if (reusedCodes[c.lang]) return { ...c, code: reusedCodes[c.lang] }
          if (fixedCodes[c.lang]) return { ...c, code: fixedCodes[c.lang] }
          if (verification?.[c.lang]?.accepted) {
            const prev = (draft?.codes || []).find((x) => x.lang === c.lang)
            if (prev) return { ...c, code: prev.code }
          }
          return c
        })
        draft = { ...generated, codes: nextCodes }
        item.draft = draft
        item.providerUsed = lastProvider
        const styleLangs = targetLanguages.filter((l) => !reusedCodes[l] && !fixedCodes[l])
        item.styleWarnings = checkStyle(draft, styleLangs)
        if (item.styleWarnings.length) appendLog(item, '风格检查提示：' + item.styleWarnings.join('；'))
        else appendLog(item, `${Object.keys(fixedCodes).length ? 'AI 已补全' : 'AI 已生成'}第 ${round + 1} 版题解（${lastProvider}）`)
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
            appendLog(item, '已通过，等待手动写入题解库')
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

  async function createTask({ problemIds = [], styleId = '', providerMode = 'auto', languages = ['cpp', 'python'], maxFixAttempts = 2, autoAdopt = false, extraPrompt = '', trainingId = 0, groupId = 0, trainingTitle = '' } = {}) {
    await load()
    const ids = [...new Set((Array.isArray(problemIds) ? problemIds : []).map(String).filter(Boolean))]
    if (!ids.length) throw Object.assign(new Error('先选择题号'), { statusCode: 400 })
    const langs = (Array.isArray(languages) ? languages : []).filter((l) => l === 'cpp' || l === 'python')
    if (!langs.length) throw Object.assign(new Error('至少选择一种语言'), { statusCode: 400 })
    const promptText = String(extraPrompt ?? '').trim().slice(0, 2000)
    const trainId = Math.max(0, Number(trainingId) || 0)
    const grpId = Math.max(0, Number(groupId) || 0)
    const trainTitle = str(trainingTitle).slice(0, 120)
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
        acceptedCodeSource: null,
        existingSolutionCount: existing,
        logs: [],
        createdAt: nowIso(),
        updatedAt: nowIso()
      })
    }
    const taskId = uid('task')
    const task = {
      id: taskId,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      status: 'queued',
      styleId: style.id,
      styleName: style.name,
      providerMode,
      languages: langs,
      maxFixAttempts: Math.min(3, Math.max(0, Number(maxFixAttempts) || 0)),
      autoAdopt: autoAdopt === true,
      extraPrompt: promptText,
      trainingId: trainId,
      groupId: grpId,
      trainingTitle: trainTitle,
      pauseRequested: false,
      cancelRequested: false,
      aiConversation: {
        enabled: true,
        taskId,
        providerId: '',
        providerName: '',
        shared: true,
        sessions: {},
        events: [],
        createdAt: nowIso(),
        updatedAt: nowIso()
      },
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
      verification: {}, adoptedSolutionId: '', acceptedCodeSource: null, updatedAt: nowIso()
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
    await cleanupConversationFiles(task.id)
    return { ok: true }
  }

  return { load, createTask, listTasks, getTask, pauseTask, resumeTask, cancelTask, retryItem, adoptManual, deleteTask }
}