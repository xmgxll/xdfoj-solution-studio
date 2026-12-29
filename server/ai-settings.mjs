// AI 通道、风格模板与提示词构建
import fsp from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { doubaoModelRate, isDoubaoCli } from './doubao-rates.mjs'

const LEGACY_TIER_RATES = { free: 0, low: 0.5, standard: 1, high: 2 }

export const DEFAULT_CPP_EXAMPLE = `#include<bits/stdc++.h>
using namespace std;
bool f[30]; // f[i]-第i只蚂蚁的方向，向右走为1，向左走为0
int main(){
int n1,n2,t; // n1-第一队蚂蚁数量，n2-第二队蚂蚁数量，t-经过的秒数
string s,s1,s2; // s-模拟队列的当前排列，s1-第一队输入顺序，s2-第二队输入顺序
cin>>n1>>n2>>s1>>s2>>t; // 读入两队数量、两队排列顺序和秒数T
reverse(s1.begin(),s1.end()); // 第一队从左边过来，反转后与观察者视角一致
s=s1+s2; // 把两队拼成一整排，按从左到右的顺序存放
for(int i=0;i<n1;i++) f[i]=1; // 第一队蚂蚁都向右走，标记方向为1

for(int i=0;i<t;i++){ // 模拟经过t秒
bool w[27]={0}; // w[j]-第j只蚂蚁这一秒是否已经交换过，防止重复交换
for(int j=0;j<n1+n2-1;j++){ // 从左到右扫描相邻的一对蚂蚁
if(f[j]==1&&f[j+1]==0&&!w[j]&&!w[j+1]){ // 左边朝右、右边朝左且本秒都未交换过
swap(s[j],s[j+1]); // 两只蚂蚁互相跳过，交换位置
swap(f[j],f[j+1]); // 两只蚂蚁的方向也跟着一起交换
w[j]=w[j+1]=1; // 标记这两只蚂蚁本秒已经交换过
}
}
}
cout<<s; // 输出T秒后蚂蚁的排列顺序

return 0;
}`

export function defaultStyle() {
  return {
    id: 'cpp14-standard',
    name: 'C++14 课堂题解风格',
    cppRules: [
      '使用 C++14 标准，不使用 C++17 及以上语法',
      '头文件固定写 #include<bits/stdc++.h>，下一行 using namespace std;',
      '紧凑写法：运算符两侧、逗号后、关键字后不额外加空格，例如 for(int i=0;i<n;i++){、if(a==b){',
      '变量按类型成组声明在同一行，例如 int n1,n2,t;',
      '全局数组/状态数组单独声明并说明含义',
      '主函数写成 int main(){，return 0; 前留一个空行',
      '排序比较器写成独立 cmp 函数，不使用匿名 lambda',
      '不写调试输出、占位代码、TODO'
    ],
    pythonRules: [
      '使用 Python 3 标准写法，不依赖第三方库',
      '输入使用 sys.stdin.read().split() 或 input()，输出使用 print',
      '变量命名简洁清晰，函数入口使用 def main(): 和 if __name__ == "__main__":',
      '不写调试输出、占位代码、TODO'
    ],
    commentRules: [
      '所有注释使用中文',
      '变量声明行尾注释说明每个变量含义，格式如 // n-变量含义',
      '关键语句行尾用简短注释说明这一步在做什么',
      '全局数组/状态数组的行尾注释写清下标含义',
      '简单重复的语句可省略注释，不写重复题面或废话注释',
      'Python 与 C++ 使用同一套中文注释风格'
    ],
    forbidden: [
      'Markdown 代码围栏',
      'C++17 及以上语法（if constexpr、auto [a,b]、std::optional、std::string_view 等）',
      'TODO、占位代码、未完成标记',
      'cout/print 调试信息'
    ],
    cppExample: DEFAULT_CPP_EXAMPLE,
    pythonExample: ''
  }
}

function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}
function str(v) { return String(v ?? '').trim() }
function isWorkbuddyCli(p = {}) {
  if (p.type !== 'cli') return false
  const args = Array.isArray(p.args) ? p.args : []
  return /workbuddy-local\.py/i.test([p.command, ...args].map((x) => String(x || '')).join(' '))
}
function cliConversationKind(p = {}) {
  if (p.type !== 'cli') return 'stateless'
  if (isDoubaoCli(p)) return 'doubao'
  if (isWorkbuddyCli(p)) return 'workbuddy'
  return 'stateless'
}
function strList(v) {
  if (Array.isArray(v)) return v.map((x) => str(x)).filter(Boolean)
  if (typeof v === 'string') return v.split(/\r?\n/).map((x) => x.replace(/^[-*•]\s*/, '').trim()).filter(Boolean)
  return []
}
function normalizeCreditRate(v, legacyTier) {
  const raw = String(v ?? '').trim()
  if (raw !== '') {
    const n = Number(raw)
    if (Number.isFinite(n) && n >= 0) return Math.min(999, Math.round(n * 100) / 100)
  }
  return LEGACY_TIER_RATES[legacyTier] ?? 1
}
function normalizeArgs(v) {
  if (Array.isArray(v)) return v.map((x) => String(x ?? '')).filter((x) => x !== '')
  if (typeof v === 'string') return v.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
  return []
}
function normalizeProvider(p = {}) {
  const type = p.type === 'cli' ? 'cli' : 'api'
  const args = normalizeArgs(p.args)
  const model = str(p.model)
  const modelName = str(p.modelName)
  let creditRate = normalizeCreditRate(p.creditRate, p.costTier)
  if (isDoubaoCli({ type, name: p.name, command: p.command, args })) {
    const actual = doubaoModelRate(modelName, model)
    if (actual !== null) creditRate = actual
  }
  return {
    id: str(p.id) || uid('prov'),
    name: str(p.name) || (type === 'cli' ? 'CLI 通道' : 'API 通道'),
    type,
    enabled: p.enabled !== false,
    creditRate,
    timeoutSec: Math.min(600, Math.max(10, Number(p.timeoutSec) || 120)),
    baseUrl: str(p.baseUrl),
    model,
    modelName,
    apiKey: str(p.apiKey),
    maxTokens: Math.min(16384, Math.max(512, Number(p.maxTokens) || 6144)),
    command: str(p.command),
    args,
    promptMode: p.promptMode === 'arg' ? 'arg' : 'stdin',
    cwd: str(p.cwd),
    shell: p.shell === true
  }
}

function normalizeStyle(s = {}) {
  return {
    id: str(s.id) || uid('style'),
    name: str(s.name) || '默认风格',
    cppRules: strList(s.cppRules),
    pythonRules: strList(s.pythonRules),
    commentRules: strList(s.commentRules),
    forbidden: strList(s.forbidden),
    cppExample: String(s.cppExample ?? '').replace(/\r\n/g, '\n').trimEnd(),
    pythonExample: String(s.pythonExample ?? '').replace(/\r\n/g, '\n').trimEnd()
  }
}

function maskKey(key) {
  const s = String(key || '')
  if (!s) return ''
  if (s.length <= 8) return '••••' + s.slice(-2)
  return '••••' + s.slice(-4)
}
function publicProvider(p) {
  const { apiKey, ...rest } = p
  return { ...rest, apiKey: '', hasApiKey: !!apiKey, apiKeyHint: maskKey(apiKey) }
}
function pickText(v) {
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number') return String(v)
  if (Array.isArray(v)) return v.map(pickText).join('\n')
  if (typeof v === 'object') return pickText(v.text ?? v.content ?? v.html ?? v.value ?? '')
  return String(v)
}
function decodeEntities(s) {
  return String(s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
}
function parseExamplesHtml(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return []
  const out = []
  const re = /<input>([\s\S]*?)<\/input>\s*<output>([\s\S]*?)<\/output>/gi
  let m
  while ((m = re.exec(raw))) {
    out.push({ input: decodeEntities(m[1]).replace(/^\n+|\n+$/g, ''), output: decodeEntities(m[2]).replace(/^\n+|\n+$/g, '') })
  }
  return out
}
function normalizeSamples(data) {
  let list = data?.sampleList || data?.samples || data?.sample || data?.problem?.sampleList || data?.problem?.samples
  const ex = data?.examples ?? data?.problem?.examples
  if (typeof ex === 'string' && ex.trim()) {
    const parsed = parseExamplesHtml(ex)
    if (parsed.length) return parsed
  }
  if (data?.problem?.sampleInput !== undefined || data?.problem?.sampleOutput !== undefined) {
    list = [{ input: data.problem.sampleInput, output: data.problem.sampleOutput }]
  }
  if (!Array.isArray(list)) return []
  if (list.length && typeof list[0] === 'string') {
    const parsed = parseExamplesHtml(list.join('\n'))
    if (parsed.length) return parsed
  }
  return list.map((s) => ({
    input: pickText(s?.input ?? s?.in ?? s?.stdin ?? s?.sampleInput ?? ''),
    output: pickText(s?.output ?? s?.out ?? s?.stdout ?? s?.sampleOutput ?? '')
  })).filter((s) => s.input || s.output)
}

/** 把 /get-problem-detail 原始返回整理成题面（含可用语言列表） */
export function normalizeOjProblemData(data, fallbackId = '') {
  const d = data || {}
  const p = d.problem || d
  const tags = Array.isArray(d.tags) ? d.tags : (Array.isArray(p.tags) ? p.tags : [])
  const diffMap = { 0: '语法入门', 1: 'CSP-J-', 2: 'CSP-J', 3: 'CSP-J+', 4: 'CSP-S', 5: '省选', 6: 'NOI/NOI+' }
  const rawDiff = p.difficultyName || p.difficultyLabel || p.difficulty
  const difficulty = rawDiff === undefined || rawDiff === null || rawDiff === ''
    ? ''
    : (diffMap[String(rawDiff)] || pickText(rawDiff))
  return {
    id: p.id,
    ojId: str(p.problemId || fallbackId),
    title: pickText(p.title),
    difficulty,
    timeLimit: p.timeLimit ? `${p.timeLimit} ms` : '',
    memoryLimit: p.memoryLimit ? `${p.memoryLimit} MB` : '',
    tags: tags.map((t) => typeof t === 'string' ? t : pickText(t?.name || t?.tagName || t)).filter(Boolean),
    description: pickText(p.description || p.content || p.statement),
    input: pickText(p.input || p.inputDescription || p.inputDesc || p.inputFormat),
    output: pickText(p.output || p.outputDescription || p.outputDesc || p.outputFormat),
    samples: normalizeSamples(d),
    hint: pickText(p.hint || p.tip || p.hintContent || p.sampleExplain),
    languages: Array.isArray(d.languages) ? d.languages.map(String) : []
  }
}

export function createAiSettings({ dataDir, rootDir = process.cwd() }) {
  const configFile = path.join(dataDir, 'ai-config.json')
  const stylesFile = path.join(dataDir, 'ai-styles.json')

  async function readJson(file, fallback) {
    try { return JSON.parse(await fsp.readFile(file, 'utf8')) } catch { return fallback }
  }
  async function writeJson(file, value) {
    await fsp.mkdir(path.dirname(file), { recursive: true })
    const tmp = file + '.tmp'
    await fsp.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8')
    await fsp.rename(tmp, file)
  }
  async function loadRaw() {
    const cfg = await readJson(configFile, null)
    let providers = Array.isArray(cfg?.providers) ? cfg.providers.map(normalizeProvider) : []
    const st = await readJson(stylesFile, null)
    let styles = Array.isArray(st?.styles) ? st.styles.map(normalizeStyle) : null
    if (!styles || !styles.length) styles = [defaultStyle()]
    return { providers, styles }
  }
  async function saveRaw({ providers, styles }) {
    await writeJson(configFile, { providers: providers.map(normalizeProvider) })
    await writeJson(stylesFile, { styles: styles.map(normalizeStyle) })
  }
  async function getPublic() {
    const { providers, styles } = await loadRaw()
    return {
      providers: providers.map(publicProvider),
      styles
    }
  }
  async function saveSettings({ providers, styles } = {}) {
    const cur = await loadRaw()
    let nextProviders = cur.providers
    if (Array.isArray(providers)) {
      const oldById = new Map(cur.providers.map((p) => [p.id, p]))
      nextProviders = providers.map((rawP) => {
        const p = normalizeProvider(rawP)
        const old = oldById.get(p.id)
        const incoming = rawP?.apiKey
        if (!incoming && old?.apiKey && rawP?.clearApiKey !== true) p.apiKey = old.apiKey
        if (rawP?.clearApiKey === true) p.apiKey = ''
        return p
      })
    }
    const nextStyles = Array.isArray(styles) && styles.length ? styles.map(normalizeStyle) : cur.styles
    await saveRaw({ providers: nextProviders, styles: nextStyles })
    return getPublic()
  }
  async function resolveProvider(rawP) {
    const p = normalizeProvider(rawP)
    if (!p.apiKey && p.id) {
      const cur = await loadRaw()
      const old = cur.providers.find((x) => x.id === p.id)
      if (old?.apiKey) p.apiKey = old.apiKey
    }
    return p
  }
  async function providersFor(mode = 'auto') {
    const { providers } = await loadRaw()
    let list = providers.filter((p) => p.enabled)
    if (mode && mode !== 'auto') {
      const one = list.find((p) => p.id === mode)
      if (!one) throw new Error('所选 AI 通道不存在或未启用')
      return [one]
    }
    list = [...list].sort((a, b) => (Number(a.creditRate) || 0) - (Number(b.creditRate) || 0))
    if (!list.length) throw new Error('还没有可用的 AI 通道，去「通道与风格」添加并启用')
    return list
  }

  async function callApiProvider(p, messages) {
    if (!p.baseUrl) throw new Error(`通道「${p.name}」未填写接口地址`)
    if (!p.model) throw new Error(`通道「${p.name}」未填写模型名`)
    if (!p.apiKey) throw new Error(`通道「${p.name}」未填写 API Key`)
    const base = p.baseUrl.replace(/\/+$/, '')
    const url = /\/chat\/completions$/.test(base) ? base : `${base}/chat/completions`
    const body = { model: p.model, messages, temperature: 0.2, stream: false }
    if (p.maxTokens) body.max_tokens = p.maxTokens
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), p.timeoutSec * 1000)
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.apiKey}` },
        body: JSON.stringify(body),
        signal: ctrl.signal
      })
      const text = await r.text()
      let json = null
      try { json = JSON.parse(text) } catch { /* ignore */ }
      if (!r.ok) {
        const msg = json?.error?.message || json?.message || json?.msg || text.slice(0, 180)
        throw new Error(`API 返回 HTTP ${r.status}${msg ? '：' + msg : ''}`)
      }
      if (!json) throw new Error('API 返回的不是 JSON')
      const content = json.choices?.[0]?.message?.content ?? json.choices?.[0]?.text ?? ''
      const out = Array.isArray(content) ? content.map((x) => typeof x === 'string' ? x : x?.text || '').join('') : String(content || '')
      if (!out.trim()) throw new Error('API 返回内容为空')
      return out
    } catch (e) {
      if (e.name === 'AbortError') throw new Error(`请求超时（${p.timeoutSec} 秒）`)
      if (/fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT/i.test(String(e.message || ''))) {
        throw new Error(`无法连接接口地址 ${p.baseUrl}`)
      }
      throw e
    } finally {
      clearTimeout(timer)
    }
  }

  function runCliProcess(p, args, stdinText) {
    if (!p.command) return Promise.reject(new Error(`通道「${p.name}」未填写 CLI 命令`))
    return new Promise((resolve, reject) => {
      let child
      try {
        const shell = p.shell === true || (process.platform === 'win32' && /\.(cmd|bat)$/i.test(p.command))
        child = spawn(p.command, args, { cwd: p.cwd || rootDir, env: process.env, shell, windowsHide: true })
      } catch (e) { return reject(e) }
      let stdout = '', stderr = '', settled = false
      const finish = (err, val) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (err) reject(err)
        else resolve(val)
      }
      const timer = setTimeout(() => {
        try { child.kill() } catch { /* ignore */ }
        finish(new Error(`CLI 超时（${p.timeoutSec} 秒）`))
      }, p.timeoutSec * 1000)
      child.stdout.on('data', (d) => { stdout += d.toString('utf8'); if (stdout.length > 2 * 1024 * 1024) try { child.kill() } catch { /* ignore */ } })
      child.stderr.on('data', (d) => { stderr += d.toString('utf8'); if (stderr.length > 200000) stderr = stderr.slice(-200000) })
      child.on('error', (e) => finish(new Error(`CLI 启动失败：${e.message}`)))
      child.on('close', (code) => finish(null, { code, stdout, stderr }))
      if (stdinText) {
        try { child.stdin.write(stdinText); child.stdin.end() } catch { /* ignore */ }
      } else {
        try { child.stdin.end() } catch { /* ignore */ }
      }
    })
  }

  function cliOutputError(code, stdout, stderr) {
    const out = String(stdout || '')
    const err = String(stderr || '').trim()
    if (code !== 0 && !out.trim()) {
      return new Error(`CLI 退出码 ${code}${err ? '：' + err.slice(-300) : ''}`)
    }
    if (!out.trim()) {
      return new Error(`CLI 没有输出内容${err ? '：' + err.slice(-200) : ''}`)
    }
    return null
  }

  function prepareCliPrompt(p, prompt) {
    let args = [...(p.args || [])]
    let stdinText = prompt
    const hasPromptPlaceholder = args.some((a) => a.includes('{prompt}'))
    if (hasPromptPlaceholder) {
      args = args.map((a) => a.replaceAll('{prompt}', prompt))
      stdinText = ''
    } else if (p.promptMode === 'arg') {
      args.push(prompt)
      stdinText = ''
    }
    return { args, stdinText }
  }

  function buildFullPrompt(messages) {
    return (messages || []).map((m) => {
      const role = m?.role === 'system' ? '系统指令' : m?.role === 'assistant' ? '上一次输出' : '用户输入'
      return `【${role}】\n${m?.content ?? ''}`
    }).join('\n\n')
  }

  function buildFollowupPrompt(messages) {
    const list = Array.isArray(messages) ? messages : []
    let last = ''
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i]?.role === 'user' && String(list[i]?.content || '').trim()) {
        last = String(list[i].content).trim()
        break
      }
    }
    if (!last) last = String(list[list.length - 1]?.content || '').trim()
    return `【继续当前对话】继续遵守最开始约定的题解规范与 JSON 输出格式，只处理本次要求，不要重复或引用之前的题目内容。\n\n${last}`
  }

  function parseSessionMeta(stderr) {
    const lines = String(stderr || '').split(/\r?\n/)
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim()
      if (!line.startsWith('{') || !line.includes('session')) continue
      try {
        const o = JSON.parse(line)
        if (o?.type === 'session') {
          const sid = str(o.session_id ?? o.sessionId)
          if (sid) return { sessionId: sid, mode: str(o.mode) }
        }
      } catch { /* 跳过日志行 */ }
    }
    return null
  }

  function isSessionInvalidError(err) {
    const msg = String(err?.message || err || '')
    if (/超时|启动失败/.test(msg)) return false
    return /session|会话|not found|不存在|invalid|expired|失效|未找到|unknown|resume/i.test(msg)
  }

  function stripDoubaoSessionArgs(args) {
    const out = []
    const list = Array.isArray(args) ? args : []
    for (let i = 0; i < list.length; i++) {
      const a = String(list[i] ?? '')
      if (a === '-c' || a === '--continue') continue
      if (a === '--resume') {
        if (i + 1 < list.length && !String(list[i + 1] ?? '').startsWith('-')) i++
        continue
      }
      if (a.startsWith('--resume=')) continue
      out.push(list[i])
    }
    return out
  }

  async function callStatelessCliProvider(p, messages) {
    const prompt = buildFullPrompt(messages)
    const { args, stdinText } = prepareCliPrompt(p, prompt)
    const r = await runCliProcess(p, args, stdinText)
    const err = cliOutputError(r.code, r.stdout, r.stderr)
    if (err) throw err
    return r.stdout
  }

  async function callDoubaoCliProvider(p, messages, options = {}) {
    const meta = options.meta || {}
    const session = options.session || {}
    const existingId = str(session.sessionId)
    const pNoResume = { ...p, args: stripDoubaoSessionArgs(p.args) }
    const fullPrompt = buildFullPrompt(messages)
    const followupPrompt = buildFollowupPrompt(messages)

    async function invoke(sid) {
      const prompt = sid ? followupPrompt : fullPrompt
      const { args, stdinText } = prepareCliPrompt(pNoResume, prompt)
      const finalArgs = sid ? ['--resume', sid, ...args] : args
      const r = await runCliProcess(p, finalArgs, stdinText)
      const sMeta = parseSessionMeta(r.stderr)
      const err = cliOutputError(r.code, r.stdout, r.stderr)
      if (err) {
        if (sMeta?.sessionId) meta.sessionId = sMeta.sessionId
        throw err
      }
      return { text: r.stdout, sessionId: sMeta?.sessionId || sid || '' }
    }

    if (existingId) {
      try {
        const r = await invoke(existingId)
        meta.shared = !!r.sessionId
        meta.sessionId = r.sessionId || existingId
        meta.resumed = true
        return r.text
      } catch (e) {
        if (!isSessionInvalidError(e)) throw e
        // 原会话已失效：新建对话，改用完整提示词重新发送
      }
    }
    const r = await invoke('')
    meta.shared = !!r.sessionId
    meta.sessionId = r.sessionId
    meta.created = !existingId
    meta.recreated = !!existingId
    meta.resumed = false
    return r.text
  }

  async function callWorkbuddyCliProvider(p, messages, options = {}) {
    const meta = options.meta || {}
    const conversation = options.conversation || {}
    const session = options.session || {}
    const existingId = str(session.sessionId)
    const dir = path.join(dataDir, 'ai-sessions')
    await fsp.mkdir(dir, { recursive: true })
    const safe = (v) => String(v || 'x').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80)
    const base = `${safe(conversation.taskId || 'task')}__${safe(p.id || 'provider')}`
    const sessionFile = path.join(dir, `${base}.session.json`)
    const followupFile = path.join(dir, `${base}.followup.txt`)
    if (existingId) {
      const tmp = sessionFile + '.tmp'
      await fsp.writeFile(tmp, JSON.stringify({ sessionId: existingId }), 'utf8')
      await fsp.rename(tmp, sessionFile)
    }
    try {
      await fsp.writeFile(followupFile, buildFollowupPrompt(messages), 'utf8')
      const fullPrompt = buildFullPrompt(messages)
      const { args, stdinText } = prepareCliPrompt(p, fullPrompt)
      const finalArgs = [...args, '--session-file', sessionFile, '--followup-file', followupFile]
      const r = await runCliProcess(p, finalArgs, stdinText)
      const sMeta = parseSessionMeta(r.stderr)
      const err = cliOutputError(r.code, r.stdout, r.stderr)
      if (err) {
        if (sMeta?.sessionId) meta.sessionId = sMeta.sessionId
        throw err
      }
      const sid = sMeta?.sessionId || existingId || ''
      const mode = sMeta?.mode || (existingId ? 'resumed' : 'created')
      meta.shared = !!sid
      meta.sessionId = sid
      meta.resumed = mode === 'resumed'
      meta.created = !existingId && mode !== 'resumed'
      meta.recreated = !!existingId && mode === 'created'
      return r.stdout
    } finally {
      try { await fsp.unlink(followupFile) } catch { /* ignore */ }
    }
  }

  async function callCliProvider(p, messages, options = {}) {
    const kind = options.conversation ? cliConversationKind(p) : 'stateless'
    if (kind === 'doubao') return callDoubaoCliProvider(p, messages, options)
    if (kind === 'workbuddy') return callWorkbuddyCliProvider(p, messages, options)
    return callStatelessCliProvider(p, messages)
  }

  function listCliModels(p) {
    if (!p.command) return Promise.reject(new Error(`通道「${p.name}」未填写 CLI 命令`))
    return new Promise((resolve, reject) => {
      let child
      try {
        const shell = p.shell === true || (process.platform === 'win32' && /\.(cmd|bat)$/i.test(p.command))
        child = spawn(p.command, ['model', 'list', '--json'], { cwd: p.cwd || rootDir, env: process.env, shell, windowsHide: true })
      } catch (e) { return reject(e) }
      let stdout = '', stderr = '', settled = false
      const finish = (err, val) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (err) reject(err)
        else resolve(val)
      }
      const timer = setTimeout(() => {
        try { child.kill() } catch { /* ignore */ }
        finish(new Error('读取模型列表超时'))
      }, 30000)
      child.stdout.on('data', (d) => { stdout += d.toString('utf8'); if (stdout.length > 2 * 1024 * 1024) try { child.kill() } catch {} })
      child.stderr.on('data', (d) => { stderr += d.toString('utf8'); if (stderr.length > 200000) stderr = stderr.slice(-200000) })
      child.on('error', (e) => finish(new Error(`CLI 启动失败：${e.message}`)))
      child.on('close', (code) => {
        let models = null
        const lines = stdout.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
        for (let i = lines.length - 1; i >= 0; i--) {
          if (!lines[i].startsWith('{')) continue
          try {
            const obj = JSON.parse(lines[i])
            const arr = obj?.result?.models || obj?.models || (Array.isArray(obj?.result) ? obj.result : null)
            if (Array.isArray(arr)) { models = arr; break }
          } catch { /* 跳过日志行 */ }
        }
        if (!models) {
          try {
            const obj = JSON.parse(stdout.trim())
            const arr = obj?.result?.models || obj?.models
            if (Array.isArray(arr)) models = arr
          } catch { /* ignore */ }
        }
        if (!Array.isArray(models)) {
          const detail = stderr.trim().slice(-200) || (code !== 0 ? `退出码 ${code}` : '没有返回模型数据')
          return finish(new Error(`读取模型列表失败：${detail}`))
        }
        const out = models.map((m) => ({
          id: str(m?.id),
          name: str(m?.name) || str(m?.id),
          isDefault: m?.is_default === true,
          efforts: Array.isArray(m?.efforts) ? m.efforts.map(String) : [],
          defaultEffort: str(m?.default_effort),
          rate: doubaoModelRate(str(m?.name), str(m?.id))
        })).filter((m) => m.id)
        if (!out.length) return finish(new Error('模型列表为空'))
        finish(null, out)
      })
      try { child.stdin.end() } catch { /* ignore */ }
    })
  }

  async function listModels(input) {
    const p = await resolveProvider(input)
    const models = await listCliModels(p)
    return { models }
  }

  async function callProvider(provider, messages, options = {}) {
    if (provider.type === 'cli') return callCliProvider(provider, messages, options)
    return callApiProvider(provider, messages)
  }

  function ensureConversationSession(conversation, provider) {
    if (!conversation.sessions || typeof conversation.sessions !== 'object') conversation.sessions = {}
    if (!conversation.sessions[provider.id]) {
      conversation.sessions[provider.id] = {
        sessionId: '', turns: 0, requestCount: 0,
        createdAt: '', updatedAt: '', status: 'idle', lastError: ''
      }
    }
    return conversation.sessions[provider.id]
  }

  async function callWithFallback(mode, messages, options = {}) {
    const list = await providersFor(mode)
    const conversation = options.conversation && options.conversation.enabled !== false ? options.conversation : null
    let ordered = list
    if (conversation) {
      const lockedId = str(conversation.providerId)
      if (lockedId) {
        const idx = list.findIndex((p) => p.id === lockedId)
        if (idx > 0) ordered = [list[idx], ...list.slice(0, idx), ...list.slice(idx + 1)]
      }
    }
    let lastErr = null
    for (const p of ordered) {
      const session = conversation ? ensureConversationSession(conversation, p) : null
      const meta = {}
      try {
        const text = await callProvider(p, messages, { conversation, session, meta })
        const shared = meta.shared === true
        let switched = false
        if (conversation) {
          const prev = str(conversation.providerId)
          switched = !!(prev && prev !== p.id)
          const now = new Date().toISOString()
          conversation.providerId = p.id
          conversation.providerName = p.name
          conversation.shared = shared
          conversation.updatedAt = now
          if (switched) conversation.switchedFrom = prev
          if (session) {
            if (meta.sessionId) session.sessionId = str(meta.sessionId)
            session.updatedAt = now
            if (shared) {
              if (meta.created || meta.recreated) {
                session.turns = 1
                session.createdAt = now
              } else {
                if (!session.createdAt) session.createdAt = now
                session.turns = (Number(session.turns) || 0) + 1
              }
              session.status = 'active'
              session.lastError = ''
            } else {
              session.requestCount = (Number(session.requestCount) || 0) + 1
              session.lastError = ''
            }
          }
        }
        return {
          text,
          provider: p,
          shared,
          created: meta.created === true,
          recreated: meta.recreated === true,
          resumed: meta.resumed === true,
          switched
        }
      } catch (e) {
        lastErr = e
        if (conversation && session) {
          session.lastError = String(e?.message || e).slice(0, 300)
          session.updatedAt = new Date().toISOString()
        }
      }
    }
    throw lastErr || new Error('没有可用的 AI 通道')
  }

  async function testProvider(input) {
    const p = await resolveProvider(input)
    const started = Date.now()
    const text = await callProvider(p, [
      { role: 'system', content: '你是接口连通性测试，只回复 JSON：{"ok":true}' },
      { role: 'user', content: '请回复 {"ok":true}' }
    ])
    return { ok: true, ms: Date.now() - started, sample: String(text).trim().slice(0, 160), provider: publicProvider(p) }
  }

  return { loadRaw, getPublic, saveSettings, resolveProvider, providersFor, callProvider, callWithFallback, testProvider, listModels, dataDir }
}

/* ---------------- JSON 解析、提示词、风格检查 ---------------- */

function stripAnsi(s) { return String(s || '').replace(/\x1b\[[0-9;]*m/g, '') }
function findJsonObject(text) {
  const raw = stripAnsi(text)
  const fenced = [...raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1].trim())
  for (const block of fenced) {
    try { const o = JSON.parse(block); if (o && typeof o === 'object') return o } catch { /* try next */ }
  }
  const trimmed = raw.trim()
  try { const o = JSON.parse(trimmed); if (o && typeof o === 'object') return o } catch { /* scan */ }
  for (let start = raw.indexOf('{'); start >= 0; start = raw.indexOf('{', start + 1)) {
    let depth = 0, inStr = false, esc = false
    for (let i = start; i < raw.length; i++) {
      const ch = raw[i]
      if (inStr) {
        if (esc) esc = false
        else if (ch === '\\') esc = true
        else if (ch === '"') inStr = false
        continue
      }
      if (ch === '"') { inStr = true; continue }
      if (ch === '{') depth++
      else if (ch === '}') {
        depth--
        if (depth === 0) {
          const candidate = raw.slice(start, i + 1)
          try {
            const o = JSON.parse(candidate)
            if (o && typeof o === 'object' && (o.codes || o.ideaMd || o.title)) return o
          } catch { /* try next brace */ }
          break
        }
      }
    }
  }
  return null
}
function cleanCode(v) {
  let s = String(v ?? '').replace(/\r\n?/g, '\n')
  s = s.replace(/^\s*```[a-zA-Z0-9+#-]*\s*\n?/, '').replace(/\n?\s*```\s*$/, '')
  return s.split('\n').map((line) => line.replace(/[ \t]+$/g, '')).join('\n').replace(/^\n+|\n+$/g, '')
}
function codeKey(lang, value) {
  const k = str(lang).toLowerCase()
  if (k.includes('python') || k === 'py' || k === 'py3') return 'python'
  if (k.includes('c') || k.includes('cpp')) return 'cpp'
  return k
}
function normalizeDraftObject(obj, languages, prefillCodes = {}) {
  if (!obj || typeof obj !== 'object') throw new Error('AI 返回的不是 JSON 对象')
  const codes = {
    cpp: prefillCodes.cpp ? cleanCode(prefillCodes.cpp) : '',
    python: prefillCodes.python ? cleanCode(prefillCodes.python) : ''
  }
  if (Array.isArray(obj.codes)) {
    for (const c of obj.codes) {
      const key = codeKey(c?.lang || c?.language, c)
      if (key === 'cpp' || key === 'python') {
        const parsed = cleanCode(c?.code || c?.content || '')
        if (parsed) codes[key] = parsed
      }
    }
  } else if (obj.codes && typeof obj.codes === 'object') {
    for (const [k, v] of Object.entries(obj.codes)) {
      const key = codeKey(k, v)
      if (key === 'cpp' || key === 'python') {
        const parsed = cleanCode(typeof v === 'string' ? v : (v?.code || v?.content || ''))
        if (parsed) codes[key] = parsed
      }
    }
  }
  if (obj.cpp || obj.cppCode || obj.codeCpp) codes.cpp = codes.cpp || cleanCode(obj.cpp || obj.cppCode || obj.codeCpp)
  if (obj.python || obj.pythonCode || obj.codePython) codes.python = codes.python || cleanCode(obj.python || obj.pythonCode || obj.codePython)
  const langList = (languages && languages.length ? languages : ['cpp', 'python'])
  for (const l of langList) {
    if (!codes[l]) throw new Error(`AI 返回缺少 ${l === 'cpp' ? 'C++14' : 'Python 3'} 代码（可能输出被截断，建议调大 maxTokens 或换模型）`)
  }
  const tags = Array.isArray(obj.tags) ? obj.tags.map((x) => str(x)).filter(Boolean) : strList(obj.tags)
  return {
    title: str(obj.title) || 'AI 题解',
    tags,
    ideaMd: String(obj.ideaMd ?? obj.idea ?? obj.thinking ?? '').trim(),
    timeComplexity: str(obj.timeComplexity ?? obj.time ?? ''),
    spaceComplexity: str(obj.spaceComplexity ?? obj.space ?? ''),
    notes: str(obj.notes ?? obj.note ?? ''),
    codes: langList.map((l) => ({ lang: l, code: codes[l] }))
  }
}
export function parseDraftText(text, languages, prefillCodes = {}) {
  const obj = findJsonObject(text)
  if (!obj) throw new Error('AI 返回的不是题解 JSON，可能没按格式输出')
  return normalizeDraftObject(obj, languages, prefillCodes)
}

function bulletList(list) {
  return (list || []).length ? list.map((x) => `- ${x}`).join('\n') : '- 无特别要求'
}
export function buildMessages({ problem, style, languages = ['cpp', 'python'], repair = null, extraPrompt = '', acceptedCode = null }) {
  const langNames = languages.map((l) => l === 'cpp' ? 'C++14' : l === 'python' ? 'Python 3' : l).join(' 和 ')
  const hasAccepted = !!(acceptedCode && String(acceptedCode.code || '').trim())
  const sys = `你是一位信息学竞赛教练，负责为新东方 OJ 编写课堂题解。请根据题目和以下风格标准生成一份完整题解。

【C++14 代码规范】
${bulletList(style.cppRules)}

【Python 3 代码规范】
${bulletList(style.pythonRules)}

【注释规范（C++ 与 Python 都遵守）】
${bulletList(style.commentRules)}

【禁止事项】
${bulletList(style.forbidden)}

【C++14 标准风格示例】
${style.cppExample || '（无示例）'}
${style.pythonExample ? `\n【Python 3 标准风格示例】\n${style.pythonExample}` : ''}

【输出要求】
必须只输出一个合法 JSON 对象，不要 Markdown 代码围栏，不要任何解释文字。格式如下：
{"title":"简短题解名称","tags":["算法标签"],"ideaMd":"Markdown 格式的解题思路，分步骤说明","timeComplexity":"O(...)","spaceComplexity":"O(...)","notes":"易错点或老师备注","codes":{"cpp":"完整 C++14 代码","python":"完整 Python 3 代码"}}
本次需要生成的语言：${langNames}。不需要的语言可以给空字符串，但需要的语言代码必须完整、可直接编译运行并通过题目。
${hasAccepted ? '这道题用户已经通过 OJ，已通过的代码会提供在用户消息里。如果这份代码属于本次需要生成的语言，必须保持原有代码逻辑、语句、结构和变量名完全不变，只按上面的代码与注释规范补充中文行尾注释（说明变量、关键步骤和易错处），不得改动代码本身；同时删掉原代码末尾的提交信息注释，也不要新增提交号、作者、提交时间等提交信息注释。然后补全题解标题、标签、解题思路、复杂度、易错点备注，并按需生成其他语言的代码。其他新生成的代码必须严格遵守上面的代码风格与注释规范。\n' : '代码必须严格遵守上面的代码风格与注释规范，C++ 必须使用 C++14 标准。'}`
  const samples = (problem.samples || []).slice(0, 5).map((s, i) => `样例 ${i + 1} 输入：\n${s.input}\n样例 ${i + 1} 输出：\n${s.output}`).join('\n\n')
  const extra = str(extraPrompt).slice(0, 2000)
  let user = `【题目】${problem.ojId || ''} ${problem.title || ''}
【难度】${problem.difficulty || '未标注'}
【标签】${(problem.tags || []).join('、') || '无'}
【时间限制】${problem.timeLimit || '未知'}
【内存限制】${problem.memoryLimit || '未知'}

【题目描述】
${problem.description || '（无）'}

【输入格式】
${problem.input || '（无）'}

【输出格式】
${problem.output || '（无）'}

${samples ? '【样例】\n' + samples : ''}

【提示】
${problem.hint || '（无）'}

${hasAccepted ? `【已通过的代码（${acceptedCode.sourceLabel || 'OJ'}，${acceptedCode.language || ''}）】
${acceptedCode.code}

` : ''}请生成整道题的题解包，包含解题思路、复杂度、易错点和 ${langNames} 参考代码。${hasAccepted ? '已通过代码对应本次需要的语言时，保留原代码逻辑、语句和结构不变，只补充中文行尾注释，不要添加或保留提交号、作者、提交时间等提交信息注释；围绕已通过代码补全其他题解内容。' : ''}${extra ? `

【老师补充提示词】
${extra}
以上补充要求与题目一起生效，生成和修复时都要遵守；但不能改变要求的 JSON 输出格式、代码语言版本与代码/注释风格规范。` : ''}`
  if (repair) {
    const failed = Object.entries(repair.verification || {}).filter(([, v]) => v && !v.accepted)
      .map(([l, v]) => `- ${l === 'cpp' ? 'C++14' : 'Python 3'}：${v.verdict} ${v.verdictLabel || ''}${v.detail ? '（' + v.detail + '）' : ''}`).join('\n')
    let prevDraft = ''
    if (repair.draft) {
      const codes = Object.fromEntries((repair.draft.codes || []).map((c) => [c.lang, c.code]))
      prevDraft = JSON.stringify({
        title: repair.draft.title || '',
        tags: repair.draft.tags || [],
        ideaMd: repair.draft.ideaMd || '',
        timeComplexity: repair.draft.timeComplexity || '',
        spaceComplexity: repair.draft.spaceComplexity || '',
        notes: repair.draft.notes || '',
        codes
      }, null, 2)
    }
    user += `

【上一次生成的题解 JSON】
${prevDraft || '（无）'}

【OJ 判题反馈】
上一次生成的代码在 XDFOJ 提交后未通过：
${failed || '- 未通过'}
${repair.feedback ? '错误信息：' + repair.feedback : ''}
请根据判题反馈修正未通过的代码，已通过的代码必须保持原样，不要改动已通过的语言。${hasAccepted ? '已通过语言的代码（包括已补充的注释）保持不动，不要改写。' : ''}仍然只输出完整 JSON，遵守同样的代码和注释风格规范。`
  }
  return [
    { role: 'system', content: sys },
    { role: 'user', content: user }
  ]
}

/** 返回风格检查警告（客观、可解释的提示，不阻断 OJ） */
export function checkStyle(draft, languages = ['cpp', 'python']) {
  const warnings = []
  const codes = Object.fromEntries((draft.codes || []).map((c) => [c.lang, c.code]))
  if (languages.includes('cpp') && codes.cpp) {
    const code = codes.cpp
    const cpp17 = [
      [/\bif\s+constexpr\b/, 'if constexpr（C++17）'],
      [/\bauto\s*\[/, '结构化绑定（C++17）'],
      [/\bstd::optional\b/, 'std::optional（C++17）'],
      [/\bstd::string_view\b/, 'std::string_view（C++17）'],
      [/\bstd::filesystem\b/, 'std::filesystem（C++17）'],
      [/\bstd::clamp\b/, 'std::clamp（C++17）']
    ]
    for (const [re, label] of cpp17) if (re.test(code)) warnings.push(`C++ 使用了 ${label}，不符合 C++14`)
    if (!/#include\s*<\s*bits\/stdc\+\+\.h\s*>/.test(code)) warnings.push('C++ 未使用 #include<bits/stdc++.h> 头文件')
    if (!/using\s+namespace\s+std\s*;/.test(code)) warnings.push('C++ 缺少 using namespace std;')
    const nonBlank = code.split('\n').filter((l) => l.trim() && !/^[{}\s]+$/.test(l))
    const commented = nonBlank.filter((l) => /\/\//.test(l)).length
    if (nonBlank.length >= 8 && commented / nonBlank.length < 0.35) warnings.push('C++ 行尾注释覆盖偏少，建议关键语句补充中文注释')
    if (/(^|\n)\s*\/\/\s*(TODO|FIXME)/i.test(code)) warnings.push('C++ 含 TODO/FIXME 标记')
  }
  if (languages.includes('python') && codes.python) {
    const code = codes.python
    if (/^\s*#.*TODO|^.*\bTODO\b/m.test(code)) warnings.push('Python 含 TODO 标记')
    const nonBlank = code.split('\n').filter((l) => l.trim())
    const commented = nonBlank.filter((l) => /#/.test(l)).length
    if (nonBlank.length >= 8 && commented / nonBlank.length < 0.3) warnings.push('Python 注释覆盖偏少，建议关键语句补充中文注释')
    if (!/[\u4e00-\u9fa5]/.test(code)) warnings.push('Python 注释中没有检测到中文注释')
  }
  return warnings
}

/** 供编辑页/调试用：返回当前默认风格模板结构 */
export { normalizeStyle, normalizeProvider }