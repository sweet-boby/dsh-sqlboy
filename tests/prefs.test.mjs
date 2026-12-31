import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDatabasePrefs } from '../lib/client/prefs.js'

/** A minimal localStorage stand-in. */
function memoryStorage() {
  const map = new Map()
  return {
    map,
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, value) },
    removeItem: key => { map.delete(key) },
  }
}

test('a choice is remembered per connection', () => {
  const prefs = createDatabasePrefs(memoryStorage())
  assert.equal(prefs.get('c1'), undefined)
  prefs.set('c1', 'app_db')
  prefs.set('c2', 'analytics_db')
  assert.equal(prefs.get('c1'), 'app_db')
  assert.equal(prefs.get('c2'), 'analytics_db')
})

test('a null choice forgets the connection', () => {
  const prefs = createDatabasePrefs(memoryStorage())
  prefs.set('c1', 'app_db')
  prefs.set('c1', null)
  assert.equal(prefs.get('c1'), undefined)
})

test('a fresh card restores the last connection and its own database', () => {
  const storage = memoryStorage()
  const first = createDatabasePrefs(storage)
  first.setTarget('mysql', 'app_db')
  first.setTarget('starrocks', 'temp')
  const next = createDatabasePrefs(storage)
  assert.equal(next.lastConnection(), 'starrocks')
  assert.equal(next.get('starrocks'), 'temp')
  assert.equal(next.get('mysql'), 'app_db')
  next.setTarget('starrocks', null)
  assert.equal(createDatabasePrefs(storage).get('starrocks'), null)
  assert.equal(createDatabasePrefs(storage).get('unknown'), undefined)
})

test('the same connection is stored once', () => {
  const storage = memoryStorage()
  const prefs = createDatabasePrefs(storage)
  prefs.set('c1', 'a')
  prefs.set('c1', 'b')
  assert.equal(prefs.get('c1'), 'b')
  assert.equal(JSON.parse(storage.getItem('dsh-sqlboy/databases')).length, 1)
})

test('memory is capped, keeping the newest entries', () => {
  const prefs = createDatabasePrefs(memoryStorage())
  for (let index = 0; index < 45; index += 1) prefs.set('c' + String(index), 'db')
  assert.equal(prefs.get('c0'), undefined)
  assert.equal(prefs.get('c44'), 'db')
})

test('a corrupted store degrades to empty instead of throwing', () => {
  const storage = memoryStorage()
  storage.setItem('dsh-sqlboy/databases', 'not json')
  const prefs = createDatabasePrefs(storage)
  assert.equal(prefs.get('c1'), undefined)
  prefs.set('c1', 'app_db')
  assert.equal(prefs.get('c1'), 'app_db')
})

test('a blocked store never breaks a run', () => {
  const blocked = {
    getItem() { throw new Error('denied') },
    setItem() { throw new Error('denied') },
  }
  const prefs = createDatabasePrefs(blocked)
  assert.equal(prefs.get('c1'), undefined)
  prefs.set('c1', 'app_db')
})

test('no storage at all is tolerated', () => {
  const prefs = createDatabasePrefs(undefined)
  prefs.set('c1', 'app_db')
  assert.equal(prefs.get('c1'), undefined)
})

test('SLS project and time-range preferences stay isolated from DBX connection memory', () => {
  const storage = memoryStorage()
  const prefs = createDatabasePrefs(storage)
  prefs.setTarget('mysql-1', 'app_db')
  prefs.setTarget('sls:cn-beijing:proj-a', 'app-logs')
  prefs.setTimeRange('last_6h')
  assert.equal(prefs.lastConnection(), 'mysql-1')
  assert.equal(prefs.lastSlsConnection(), 'sls:cn-beijing:proj-a')
  assert.equal(prefs.get('sls:cn-beijing:proj-a'), 'app-logs')
  assert.equal(prefs.lastTimeRange(), 'last_6h')
})

test('DMS connection preferences stay isolated from DBX and SLS connection memory', () => {
  const storage = memoryStorage()
  const prefs = createDatabasePrefs(storage)
  prefs.setTarget('mysql-1', 'app_db')
  prefs.setTarget('sls:cn-beijing:proj-a', 'app-logs')
  prefs.setTarget('dms:1001:mysql', 'orders')
  assert.equal(prefs.lastConnection(), 'mysql-1')
  assert.equal(prefs.lastSlsConnection(), 'sls:cn-beijing:proj-a')
  assert.equal(prefs.lastDmsConnection(), 'dms:1001:mysql')
  assert.equal(prefs.get('dms:1001:mysql'), 'orders')
  prefs.setDmsConnection('dms:2002:adb_mysql')
  assert.equal(prefs.lastDmsConnection(), 'dms:2002:adb_mysql')
  assert.equal(prefs.lastConnection(), 'mysql-1')
  assert.equal(prefs.lastSlsConnection(), 'sls:cn-beijing:proj-a')
})

test('DMS order classify and recent users preferences deduplicate, cap at 10, and survive corruption', () => {
  const storage = memoryStorage()
  const prefs = createDatabasePrefs(storage)
  assert.equal(prefs.lastOrderClassify(), null)
  assert.deepEqual(prefs.recentOrderUsers(), [])

  prefs.setOrderClassify('数据修复')
  assert.equal(prefs.lastOrderClassify(), '数据修复')
  prefs.setOrderClassify('   ')
  assert.equal(prefs.lastOrderClassify(), '数据修复')

  prefs.rememberOrderUsers([
    { id: 1, nickName: 'Alice', loginName: 'alice' },
    { id: 2, nickName: 'Bob', loginName: null },
  ])
  prefs.rememberOrderUsers([
    { id: 2, nickName: 'Bob', loginName: 'bob' },
    ...Array.from({ length: 12 }, (_, i) => ({ id: i + 10, nickName: 'User ' + String(i + 10) })),
  ])
  const recent = prefs.recentOrderUsers()
  assert.equal(recent.length, 10)
  assert.equal(recent[0]?.id, 2)
  assert.equal(recent[0]?.loginName, 'bob')
  assert.equal(recent.some(u => u.id === 1), false)

  storage.setItem('dsh-sqlboy/dms-order-users', '{corrupt')
  assert.deepEqual(prefs.recentOrderUsers(), [])
  storage.setItem('dsh-sqlboy/dms-order-users', JSON.stringify([
    { id: -1, nickName: 'Invalid' },
    { id: 42, nickName: '' },
    { id: 7, nickName: 'Valid', uid: 'u-7' },
  ]))
  assert.deepEqual(prefs.recentOrderUsers(), [{ id: 7, nickName: 'Valid', uid: 'u-7' }])
})
