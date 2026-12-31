/**
 * Catalog facts for the editor's completion list, shared by every card on the
 * page and owned by the mount.
 *
 * One table listing per connection and database, one column list per table;
 * each is fetched once and kept as a promise so concurrent keystrokes share a
 * request. A failed fetch is forgotten, so the next keystroke retries it.
 *
 * @module dsh-sqlboy/client/catalog
 */

import type { ColumnMeta } from '../domain/column-meta.js'
import type { TableInfo } from '../domain/table-meta.js'
import { describeSchema } from './api.js'

/** Where a completion request reads its catalog from. */
export interface CatalogTarget {
  /** Connection id; empty when the card has none selected yet. */
  readonly connectionId: string
  /** Database, or null for the connection default. */
  readonly database: string | null
}

/** Most column lists kept before the oldest are dropped. */
const MAX_COLUMN_LISTS = 200

/** Page-scoped catalog cache. */
export class SchemaCatalog {
  private readonly tableLists = new Map<string, Promise<readonly TableInfo[]>>()
  private readonly columnLists = new Map<string, Promise<readonly ColumnMeta[]>>()
  private readonly resolvedColumns = new Map<string, readonly ColumnMeta[]>()
  private readonly controller = new AbortController()

  /**
   * @param enabled - whether the Host half serves catalog facts at all.
   */
  constructor(readonly enabled: boolean) {}

  /**
   * Tables of the target database.
   * @param target - connection and database.
   * @returns the tables, empty when the catalog cannot answer.
   */
  tables(target: CatalogTarget): Promise<readonly TableInfo[]> {
    if (!this.enabled || target.connectionId.length === 0) return Promise.resolve([])
    const key = keyOf(target)
    let request = this.tableLists.get(key)
    if (request === undefined) {
      request = describeSchema({ ...target, tables: [] }, this.controller.signal)
        .then(payload => {
          if (!payload.ok || (payload.tables.length === 0 && payload.failures.length > 0)) {
            this.tableLists.delete(key)
          }
          return payload.ok ? payload.tables : []
        })
        .catch(() => {
          this.tableLists.delete(key)
          return []
        })
      this.tableLists.set(key, request)
    }
    return request
  }

  /**
   * Columns of one table.
   * @param target - connection and database.
   * @param table - table name, schema-qualified when the statement qualified it.
   * @returns the columns, empty when the catalog does not know the table.
   */
  columns(target: CatalogTarget, table: string): Promise<readonly ColumnMeta[]> {
    if (!this.enabled || target.connectionId.length === 0) return Promise.resolve([])
    const key = keyOf(target) + '\u0000' + table.toLowerCase()
    let request = this.columnLists.get(key)
    if (request === undefined) {
      request = describeSchema({ ...target, tables: [table] }, this.controller.signal)
        .then(payload => {
          if (!payload.ok || payload.columns.length === 0) {
            this.columnLists.delete(key)
            this.resolvedColumns.delete(key)
          } else {
            this.resolvedColumns.set(key, payload.columns)
          }
          return payload.ok ? payload.columns : []
        })
        .catch(() => {
          this.columnLists.delete(key)
          this.resolvedColumns.delete(key)
          return []
        })
      this.columnLists.set(key, request)
      if (this.columnLists.size > MAX_COLUMN_LISTS) {
        const oldest = this.columnLists.keys().next().value
        if (oldest !== undefined) {
          this.columnLists.delete(oldest)
          this.resolvedColumns.delete(oldest)
        }
      }
    }
    return request
  }

  /**
   * Synchronously read cached columns for a table when already resolved.
   * @param target - connection and database.
   * @param table - table name, schema-qualified when the statement qualified it.
   * @returns cached columns, or null when not yet loaded.
   */
  peekColumns(target: CatalogTarget, table: string): readonly ColumnMeta[] | null {
    if (!this.enabled || target.connectionId.length === 0) return null
    const key = keyOf(target) + '\u0000' + table.toLowerCase()
    return this.resolvedColumns.get(key) ?? null
  }

  /** Abort every request in flight; the mount calls this on teardown. */
  dispose(): void {
    this.controller.abort()
    this.tableLists.clear()
    this.columnLists.clear()
    this.resolvedColumns.clear()
  }
}

/** Cache key of one connection and database. */
function keyOf(target: CatalogTarget): string {
  return target.connectionId + '\u0000' + (target.database ?? '')
}
