/**
 * Catalog facts about one result column, as the database describes them.
 *
 * The DBX text transport carries values only, so type and comment arrive from a
 * separate catalog lookup rather than from the result itself. Enrichment is
 * best-effort: an empty list means "nothing known", never "no such column".
 *
 * @module dsh-sqlboy/domain/column-meta
 */

/** One column as the catalog describes it. */
export interface ColumnMeta {
  /** Column name as the catalog spells it. */
  readonly name: string
  /** Declared type, for example bigint(20) or varchar(50). */
  readonly type: string
  /** Whether the column accepts NULL, or null when the catalog did not say. */
  readonly nullable: boolean | null
  /** Declared default, or null when there is none. */
  readonly defaultValue: string | null
  /** Column comment, empty when the catalog carries none. */
  readonly comment: string
  /** The column is part of the primary key. */
  readonly primaryKey: boolean
  /** Table the column belongs to, qualified as the source wrote it. */
  readonly table: string
  /** Index key indicator reported by the catalog (e.g. `PRI`, `UNI`, `MUL`, `YES`). */
  readonly key?: string | undefined
  /** Extra column attribute reported by the catalog (e.g. `auto_increment`). */
  readonly extra?: string | undefined
  /** Column collation when reported by the catalog. */
  readonly collation?: string | undefined
  /** Original table column name when the result projects an `AS` alias. */
  readonly sourceColumn?: string | undefined
}

/** Lower-cased table name without any leading schema qualifier. */
function bareTableName(table: string): string {
  const trimmed = table.trim().toLowerCase()
  const dot = trimmed.lastIndexOf('.')
  return dot >= 0 ? trimmed.slice(dot + 1) : trimmed
}

/** Combine an inline result-frame column descriptor with its matched catalog entry. */
function combineEntry(inline: ColumnMeta, cat: ColumnMeta): ColumnMeta {
  const key = cat.key ?? inline.key
  const extra = cat.extra ?? inline.extra
  const collation = cat.collation ?? inline.collation
  const sourceColumn = inline.sourceColumn ?? cat.sourceColumn
  return {
    name: inline.name,
    type: cat.type.length > 0 ? cat.type : inline.type,
    nullable: cat.nullable ?? inline.nullable,
    defaultValue: cat.defaultValue ?? inline.defaultValue,
    comment: cat.comment.length > 0 ? cat.comment : inline.comment,
    primaryKey: cat.primaryKey || inline.primaryKey,
    table: cat.table.length > 0 ? cat.table : inline.table,
    ...(key !== undefined && key.length > 0 ? { key } : {}),
    ...(extra !== undefined && extra.length > 0 ? { extra } : {}),
    ...(collation !== undefined && collation.length > 0 ? { collation } : {}),
    ...(sourceColumn !== undefined && sourceColumn.length > 0 ? { sourceColumn } : {}),
  }
}

/**
 * Merge inline column descriptors (such as DMS WebSocket `META` frames) with
 * richer catalog entries (such as `SHOW FULL COLUMNS` / `DESCRIBE`).
 *
 * Inline entries keep their result column name and order while receiving type,
 * comment, key, nullability, default, and extra facts from the best matching
 * catalog entry (disambiguated by table name and `sourceColumn` alias).
 *
 * @param inlineMeta - descriptors returned inline with query rows.
 * @param catalogMeta - descriptors fetched from table metadata lookup.
 * @returns merged column metadata preserving result column order.
 */
export function mergeColumnMeta(
  inlineMeta: readonly ColumnMeta[],
  catalogMeta: readonly ColumnMeta[],
): ColumnMeta[] {
  if (inlineMeta.length === 0) return [...catalogMeta]
  if (catalogMeta.length === 0) return [...inlineMeta]

  const matchedCatalog = new Set<number>()
  const merged: ColumnMeta[] = []
  const mergedNames = new Set<string>()

  const findMatch = (inline: ColumnMeta): number => {
    const inlineTable = bareTableName(inline.table)
    const inlineName = inline.name.toLowerCase()
    const sourceName = inline.sourceColumn?.toLowerCase() ?? inlineName

    if (inlineTable.length > 0) {
      const byTableSource = catalogMeta.findIndex(
        cat => bareTableName(cat.table) === inlineTable && cat.name.toLowerCase() === sourceName,
      )
      if (byTableSource >= 0) return byTableSource
      if (sourceName !== inlineName) {
        const byTableName = catalogMeta.findIndex(
          cat => bareTableName(cat.table) === inlineTable && cat.name.toLowerCase() === inlineName,
        )
        if (byTableName >= 0) return byTableName
      }
    }

    if (inline.sourceColumn !== undefined && inline.sourceColumn.length > 0) {
      const bySource = catalogMeta.findIndex(cat => cat.name.toLowerCase() === sourceName)
      if (bySource >= 0) return bySource
    }

    return catalogMeta.findIndex(cat => cat.name.toLowerCase() === inlineName)
  }

  for (const inline of inlineMeta) {
    const matchIndex = findMatch(inline)
    if (matchIndex >= 0) {
      matchedCatalog.add(matchIndex)
      merged.push(combineEntry(inline, catalogMeta[matchIndex]!))
    } else {
      merged.push(inline)
    }
    mergedNames.add(inline.name.toLowerCase())
  }

  catalogMeta.forEach((cat, idx) => {
    if (matchedCatalog.has(idx)) return
    const key = cat.name.toLowerCase()
    if (mergedNames.has(key)) return
    mergedNames.add(key)
    merged.push(cat)
  })

  return merged
}
