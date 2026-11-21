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
}
