// 封面标签：从已选题目汇总标签并决定封面实际展示的标签。
// layout.coverTags 为 null/未设置时表示「自动」：按出现次数取前 6 个；
// 为数组时表示用户逐个勾选的结果（空数组 = 全部不显示）。
export const MAX_COVER_TAGS = 6
export const FALLBACK_COVER_TAGS = ['题解讲义', '课堂讲义']

export function collectCoverTags(problems = []) {
  const counts = new Map()
  for (const p of problems) {
    const seen = new Set()
    for (const raw of (p?.tags || [])) {
      const name = String(raw ?? '').trim()
      if (!name || seen.has(name)) continue
      seen.add(name)
      counts.set(name, (counts.get(name) || 0) + 1)
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hans-CN'))
    .map(([name, count]) => ({ name, count }))
}

export function resolveCoverTags(layout, problems = []) {
  const candidates = collectCoverTags(problems).map((x) => x.name)
  if (Array.isArray(layout?.coverTags)) {
    const picked = new Set(layout.coverTags.map((t) => String(t ?? '').trim()).filter(Boolean))
    return candidates.filter((name) => picked.has(name)).slice(0, MAX_COVER_TAGS)
  }
  const auto = candidates.slice(0, MAX_COVER_TAGS)
  return auto.length ? auto : [...FALLBACK_COVER_TAGS]
}
