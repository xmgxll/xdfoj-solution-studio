import Dexie from 'dexie'

export const db = new Dexie('xdfoj-solution-studio')

// v1：旧版把整份题面快照存在 problems 表里
db.version(1).stores({
  problems: 'id, ojId, title, difficulty, listName, updatedAt, createdAt',
  solutions: 'id, problemId, orderIdx',
  assets: 'id',
  presets: 'id, name'
})

// v2：本地只保存「题号 + 题单 + 题解」；题面不落库，打开页面 / 导出时从 XDFOJ 实时获取。
// 升级时清理旧版留在 IndexedDB 里的题面快照字段（只保留 id / ojId / listName / createdAt / updatedAt）。
export const PROBLEM_LOCAL_FIELDS = ['id', 'ojId', 'listName', 'createdAt', 'updatedAt']
const LEGACY_STATEMENT_FIELDS = [
  'title', 'difficulty', 'timeLimit', 'memoryLimit', 'tags', 'description', 'inputDesc', 'outputDesc',
  'samples', 'hint', 'snapshotAt', 'ojUrl', 'statementIncluded'
]

db.version(2).stores({
  problems: 'id, ojId, listName, updatedAt, createdAt',
  solutions: 'id, problemId, orderIdx',
  assets: 'id',
  presets: 'id, name'
}).upgrade(async (tx) => {
  await tx.table('problems').toCollection().modify((p) => {
    for (const k of LEGACY_STATEMENT_FIELDS) delete p[k]
    if (p.ojId) p.ojId = String(p.ojId).trim().toUpperCase()
    if (p.listName === undefined) p.listName = ''
  })
})

export async function dbTransaction(fn) {
  return db.transaction('rw', db.problems, db.solutions, db.assets, db.presets, fn)
}