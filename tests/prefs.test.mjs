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
  assert.equal(prefs.get('c1'), null)
  prefs.set('c1', 'genesis')
  prefs.set('c2', 'nova')
  assert.equal(prefs.get('c1'), 'genesis')
  assert.equal(prefs.get('c2'), 'nova')
})

test('a null choice forgets the connection', () => {
  const prefs = createDatabasePrefs(memoryStorage())
  prefs.set('c1', 'genesis')
  prefs.set('c1', null)
  assert.equal(prefs.get('c1'), null)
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
  assert.equal(prefs.get('c0'), null)
  assert.equal(prefs.get('c44'), 'db')
})

test('a corrupted store degrades to empty instead of throwing', () => {
  const storage = memoryStorage()
  storage.setItem('dsh-sqlboy/databases', 'not json')
  const prefs = createDatabasePrefs(storage)
  assert.equal(prefs.get('c1'), null)
  prefs.set('c1', 'genesis')
  assert.equal(prefs.get('c1'), 'genesis')
})

test('a blocked store never breaks a run', () => {
  const blocked = {
    getItem() { throw new Error('denied') },
    setItem() { throw new Error('denied') },
  }
  const prefs = createDatabasePrefs(blocked)
  assert.equal(prefs.get('c1'), null)
  prefs.set('c1', 'genesis')
})

test('no storage at all is tolerated', () => {
  const prefs = createDatabasePrefs(undefined)
  prefs.set('c1', 'genesis')
  assert.equal(prefs.get('c1'), null)
})
