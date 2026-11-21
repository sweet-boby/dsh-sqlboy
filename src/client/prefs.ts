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

/** Most connections remembered; older entries fall off. */
const MAX_ENTRIES = 40

/** Remembered database choices. */
export interface DatabasePrefs {
  /**
   * The database last used on a connection.
   * @param connectionId - connection to look up.
   * @returns the remembered database, or null.
   */
  get(connectionId: string): string | null
  /**
   * Remember a choice; null forgets it.
   * @param connectionId - connection the choice belongs to.
   * @param database - chosen database, or null to forget.
   */
  set(connectionId: string, database: string | null): void
}

/** One remembered pair, as stored. */
type Entry = [string, string]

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
        Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string' && typeof entry[1] === 'string')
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
  return {
    get(connectionId: string): string | null {
      const entry = read().find(([id]) => id === connectionId)
      return entry === undefined ? null : entry[1]
    },
    set(connectionId: string, database: string | null): void {
      const entries = read().filter(([id]) => id !== connectionId)
      if (database !== null && database.length > 0) entries.push([connectionId, database])
      writeAll(entries)
    },
  }
}
