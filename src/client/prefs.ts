/**
 * Remembers which database was last used on each connection.
 *
 * A DBX connection often carries no default database, and a conversation is
 * usually read against the same schema over and over, so the choice is worth
 * keeping. Storage access is total: a browser that refuses localStorage simply
 * loses the memory.
 *
 * @module dsh-sqlboy/client/prefs
 */

/** Storage key holding the connection-id to database map. */
const STORAGE_KEY = 'dsh-sqlboy/databases'
const CONNECTION_KEY = 'dsh-sqlboy/connection'

/** Most connections remembered; older entries fall off. */
const MAX_ENTRIES = 40

/** Remembered database choices. */
export interface DatabasePrefs {
  /** @returns The last explicitly selected connection. */
  lastConnection(): string | null
  /** @param connectionId - the connection selected in the picker. */
  setConnection(connectionId: string): void
  /**
   * Remember the selected connection and its database together.
   * @param connectionId - selected connection.
   * @param database - selected database; null means connection default.
   */
  setTarget(connectionId: string, database: string | null): void
  /**
   * The database last used on a connection.
   * @param connectionId - connection to look up.
   * @returns the remembered database, null for an explicit default, or undefined if never selected.
   */
  get(connectionId: string): string | null | undefined
  /**
   * Remember a choice; null forgets it.
   * @param connectionId - connection the choice belongs to.
   * @param database - chosen database, or null to forget.
   */
  set(connectionId: string, database: string | null): void
}

/** One remembered pair, as stored. */
type Entry = [string, string | null]

/**
 * Build the preference store.
 * @param storage - web storage to use, or undefined when the environment has none.
 * @returns the store.
 */
export function createDatabasePrefs(storage: Storage | undefined): DatabasePrefs {
  const read = (): Entry[] => {
    if (storage === undefined) return []
    try {
      const raw = storage.getItem(STORAGE_KEY)
      if (raw === null) return []
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed)) return []
      return parsed.filter((entry): entry is Entry =>
        Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string' && (typeof entry[1] === 'string' || entry[1] === null))
    } catch {
      return []
    }
  }
  const writeAll = (entries: Entry[]): void => {
    if (storage === undefined) return
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)))
    } catch {
      // A full or blocked store only costs the memory, never the run.
    }
  }
  const setConnection = (connectionId: string): void => {
    try {
      storage?.setItem(CONNECTION_KEY, connectionId)
    } catch {
      // Storage may be disabled; the picker still works for this page.
    }
  }
  return {
    lastConnection() {
      try {
        return storage?.getItem(CONNECTION_KEY) ?? null
      } catch {
        return null
      }
    },
    setConnection,
    setTarget(connectionId, database) {
      setConnection(connectionId)
      writeAll([...read().filter(([id]) => id !== connectionId), [connectionId, database]])
    },
    get(connectionId) {
      return read().find(([id]) => id === connectionId)?.[1]
    },
    set(connectionId: string, database: string | null): void {
      const entries = read().filter(([id]) => id !== connectionId)
      if (database !== null && database.length > 0) entries.push([connectionId, database])
      writeAll(entries)
    },
  }
}
