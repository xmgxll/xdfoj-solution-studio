// 个人做题状态展示（已通过 / 未通过 / 判题中 / 未做）
export const PASS_META = {
  ac: { key: 'ac', label: '已通过', icon: 'check' },
  fail: { key: 'fail', label: '未通过', icon: 'x' },
  judging: { key: 'judging', label: '判题中', icon: 'clock' },
  todo: { key: 'todo', label: '未做', icon: '' },
  loading: { key: 'loading', label: '读取中', icon: '' },
  unknown: { key: 'unknown', label: '—', icon: '' }
}

export function passMetaOf(passMap, ojId, { loaded = false, failed = false } = {}) {
  const key = String(ojId || '').trim().toUpperCase()
  if (!key) return PASS_META.unknown
  if (!loaded) return PASS_META.loading
  if (failed && !passMap[key]) return PASS_META.unknown
  return PASS_META[passMap[key]] || PASS_META.todo
}