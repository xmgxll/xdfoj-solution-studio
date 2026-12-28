import Dexie from 'dexie'

export const db = new Dexie('xdfoj-solution-studio')

db.version(1).stores({
  problems: 'id, ojId, title, difficulty, listName, updatedAt, createdAt',
  solutions: 'id, problemId, orderIdx',
  assets: 'id',
  presets: 'id, name'
})

export async function dbTransaction(fn) {
  return db.transaction('rw', db.problems, db.solutions, db.assets, db.presets, fn)
}