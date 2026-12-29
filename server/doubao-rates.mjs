// 豆包工作模型积分倍率（2026-12 菜单口径；CLI 本身不返回倍率，按模型名/ID 匹配）
// 数据来源：豆包工作模型选择页倍率标注（豆包 2.2 Turbo 0.05x、DeepSeek V4.1 Flash 0.01x、
// Qwen 4 Max 0.47x、Qwen 3.8 Max 0.74x、Qwen 3.8 Flash 0.05x、MiniMax M4 0.38x 等）。
// Auto 为自动路由（小额免费），记 0；Doubao 2.1 Turbo 为旧版保留模型，按同系列 Pro 半价估 0.33。
const DOUBAO_RATE_RULES = [
  [/^auto$|(^|[\s_-])auto([\s_-]|$)/i, 0],
  [/2\.2[\s_-]*(turbo|preview)|seed-2-2/i, 0.05],
  [/2\.1[\s_-]*lite|seed-lite/i, 0.01],
  [/2\.1[\s_-]*pro/i, 0.65],
  [/2\.1[\s_-]*turbo/i, 0.33],
  [/deepseek[\s_-]*v?4\.1[\s_-]*flash|person-deepseek-v4-1-flash/i, 0.01],
  [/deepseek[\s_-]*v?4[\s_-]*pro|person-deepseek-v4-pro/i, 0.46],
  [/kimi[\s_-]*k3\.2[\s_-]*flash|kimi-k3-2-flash/i, 0.08],
  [/kimi[\s_-]*k3\.1[\s_-]*pro[\s_-]*(高速|highspeed)|kimi-k3-1-pro-highspeed/i, 1.44],
  [/kimi[\s_-]*k3\.1[\s_-]*pro|kimi-k3-1-pro/i, 0.95],
  [/kimi[\s_-]*k3([\s_-]|$)|kimi-k3-2/i, 1.48],
  [/qwen[\s_-]*4[\s_-]*max/i, 0.47],
  [/qwen[\s_-]*3\.8[\s_-]*max/i, 0.74],
  [/qwen[\s_-]*3\.8[\s_-]*flash/i, 0.05],
  [/glm[\s_-]*5\.4/i, 0.80],
  [/glm[\s_-]*5\.3[\s_-]*flash/i, 0.08],
  [/glm[\s_-]*5\.3/i, 0.80],
  [/minimax[\s_-]*m4[\s_-]*(高速|highspeed)|minimax-m4-highspeed/i, 0.76],
  [/minimax[\s_-]*m4/i, 0.38],
  [/mimo[\s_-]*v?2\.6[\s_-]*pro/i, 0.07],
  [/mimo[\s_-]*v?2\.6[\s_-]*flash/i, 0.03],
  [/step[\s_-]*5/i, 0.38]
]

export function doubaoModelRate(...values) {
  const text = values.filter((v) => v !== undefined && v !== null && String(v).trim() !== '').map((v) => String(v).trim()).join(' ')
  if (!text) return null
  for (const [re, rate] of DOUBAO_RATE_RULES) {
    if (re.test(text)) return rate
  }
  return null
}

export function isDoubaoCli(p = {}) {
  if (p.type !== 'cli') return false
  const args = Array.isArray(p.args) ? p.args : String(p.args || '').split(/\r?\n/)
  return /doubao/i.test([p.name, p.command, ...args].map((x) => String(x || '')).join(' '))
}