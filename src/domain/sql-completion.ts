/**
 * What the caret is pointing at, for the completion list.
 *
 * CodeMirror's SQL mode already knows keywords; what it cannot know is which
 * tables a statement uses and which aliases point where. That analysis is plain
 * text work, kept here so it is testable without a browser.
 *
 * @module dsh-sqlboy/domain/sql-completion
 */

import { extractTableRefs } from './sql-table.js'

/** One table a statement names, with the alias it goes by. */
export interface TableBinding {
  /** Table name as written, schema-qualified when the statement qualified it. */
  readonly table: string
  /** Alias, or null when the table is used by name. */
  readonly alias: string | null
}

/** Words that can follow a table name but are never its alias. */
const NOT_ALIASES = new Set([
  'where', 'on', 'join', 'left', 'right', 'inner', 'outer', 'full', 'cross', 'natural', 'group', 'order',
  'limit', 'having', 'union', 'set', 'values', 'using', 'as', 'straight_join', 'window', 'for', 'lock',
  'into', 'select', 'from', 'and', 'or', 'partition', 'force', 'use', 'ignore', 'offset', 'except', 'intersect',
])

/** `FROM|JOIN|UPDATE|INTO <table> [AS] [alias]`. */
const BINDING = /\b(?:from|join|update|into)\s+([A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)?|`[^`]+`(?:\.`[^`]+`)?)(?:\s+(?:as\s+)?([A-Za-z_][\w$]*))?/giu

/** Comma joins: `, <table> [AS] [alias]` right after a FROM list entry. */
const COMMA_BINDING = /,\s*([A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)?)(?:\s+(?:as\s+)?([A-Za-z_][\w$]*))?/giu

/**
 * Tables and aliases one statement uses.
 * @param sql - the statement around the caret.
 * @returns each binding once, in order of appearance.
 */
export function tableBindings(sql: string): TableBinding[] {
  const text = sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\//gu, ' ').replace(/'(?:[^'\\]|\\.)*'/gu, "''")
  const found: TableBinding[] = []
  const seen = new Set<string>()
  const push = (rawTable: string, rawAlias: string | undefined): void => {
    const table = rawTable.replace(/`/gu, '')
    const alias = rawAlias !== undefined && !NOT_ALIASES.has(rawAlias.toLowerCase()) ? rawAlias : null
    const key = table.toLowerCase() + ' ' + (alias ?? '').toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    found.push({ table, alias })
  }
  for (const match of text.matchAll(BINDING)) {
    if (match[1] !== undefined) push(match[1], match[2])
  }
  // A FROM list's comma entries; only within a FROM ... clause.
  const fromList = /\bfrom\s+([\s\S]*?)(?=\bwhere\b|\bgroup\b|\border\b|\blimit\b|\bjoin\b|\bhaving\b|;|$)/giu
  for (const clause of text.matchAll(fromList)) {
    const list = clause[1] ?? ''
    for (const match of list.matchAll(COMMA_BINDING)) {
      if (match[1] !== undefined) push(match[1], match[2])
    }
  }
  if (found.length === 0) {
    for (const ref of extractTableRefs(text)) push(ref.qualified, undefined)
  }
  return found
}

/**
 * The statement the caret is in: the text between the semicolons around it.
 * @param doc - the whole editor text.
 * @param caret - caret offset.
 * @returns the statement source.
 */
export function statementAt(doc: string, caret: number): string {
  const before = doc.lastIndexOf(';', caret - 1)
  const after = doc.indexOf(';', caret)
  return doc.slice(before + 1, after === -1 ? doc.length : after)
}

/**
 * Resolve the qualifier before a dot to a table name.
 * @param qualifier - the word before the dot, for example an alias.
 * @param bindings - tables the statement uses.
 * @returns the table it names, or null when the qualifier is not a table here.
 */
export function resolveQualifier(qualifier: string, bindings: readonly TableBinding[]): string | null {
  const lower = qualifier.toLowerCase()
  for (const binding of bindings) {
    if (binding.alias !== null && binding.alias.toLowerCase() === lower) return binding.table
  }
  for (const binding of bindings) {
    const bare = binding.table.split('.').pop() ?? binding.table
    if (bare.toLowerCase() === lower || binding.table.toLowerCase() === lower) return binding.table
  }
  return null
}

/**
 * Bare name of a possibly schema-qualified table.
 * @param table - table name as written.
 * @returns the part after the last dot.
 */
export function bareTable(table: string): string {
  return table.split('.').pop() ?? table
}
