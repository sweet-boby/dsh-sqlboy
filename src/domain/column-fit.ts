/**
 * How wide a result column should be before the reader drags it.
 *
 * The width comes from the widest thing the column will show: the column name,
 * its declared type, its comment, and a sample of its values. Long values are
 * capped so one 2000-character cell cannot own the whole card, and the result is
 * clamped to a range that stays readable.
 *
 * Measuring is injected because the browser measures with a canvas while tests
 * measure with a fixed estimate; nothing here touches the DOM.
 *
 * @module dsh-sqlboy/domain/column-fit
 */

/** Everything a width decision reads. */
export interface ColumnFit {
  /** Column name as the result reported it. */
  readonly name: string
  /** Declared type from the catalog, empty when unknown. */
  readonly type: string
  /** Catalog comment, empty when unknown. */
  readonly comment: string
  /** Values sampled from the column, in result order. */
  readonly values: readonly string[]
}

/** Limits one column obeys. */
export interface ColumnFitPolicy {
  /** Narrowest allowed width in pixels. */
  readonly min: number
  /** Widest allowed width in pixels. */
  readonly max: number
  /** Room a cell needs beyond its text, in pixels. */
  readonly padding: number
  /** Longest value text considered, in characters. */
  readonly sampleChars: number
}

/** Defaults for an inline result card. */
export const DEFAULT_COLUMN_FIT: ColumnFitPolicy = {
  min: 76,
  max: 300,
  padding: 26,
  sampleChars: 40,
}

/** Declared types worth right-aligning. */
const NUMERIC_TYPE = /^(?:tiny|small|medium|big)?int|^long|^decimal|^numeric|^float|^double|^real|^year/u

/** A value that reads as a number. */
const NUMERIC_VALUE = /^-?\d+(?:\.\d+)?$/u

/**
 * Whether a declared type is numeric.
 * @param type - declared type such as `bigint(20)`, empty when unknown.
 * @returns true when the column's values align right.
 */
export function isNumericType(type: string): boolean {
  return NUMERIC_TYPE.test(type.toLowerCase())
}

/**
 * Whether a column's values read as numbers.
 * @param values - non-null cell texts.
 * @returns true when at least one value is present and all of them parse.
 */
export function looksNumeric(values: readonly string[]): boolean {
  let seen = false
  for (const value of values) {
    if (value.length === 0) continue
    if (!NUMERIC_VALUE.test(value)) return false
    seen = true
  }
  return seen
}

/**
 * Width one column wants, in pixels.
 * @param fit - the column's name, type, comment, and sampled values.
 * @param measure - pixel width of a string in the grid's font.
 * @param policy - limits and padding.
 * @returns the width, rounded to whole pixels.
 */
export function fitColumnWidth(
  fit: ColumnFit,
  measure: (text: string) => number,
  policy: ColumnFitPolicy = DEFAULT_COLUMN_FIT,
): number {
  let widest = measure(fit.name)
  if (fit.type.length > 0) widest = Math.max(widest, measure(fit.type))
  // A comment is context, not content: it may widen a column but not define it.
  if (fit.comment.length > 0) widest = Math.max(widest, Math.min(measure(fit.comment), widest * 2))
  const cap = measure('x'.repeat(policy.sampleChars))
  for (const value of fit.values) widest = Math.max(widest, Math.min(measure(value), cap))
  return Math.round(Math.min(Math.max(widest + policy.padding, policy.min), policy.max))
}
