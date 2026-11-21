import type { ResultCell } from '../domain/result-set.js'

function epochMillis(text: string): number | null {
  if (/^[1-9]\d{9}$/.test(text)) return Number(text) * 1000
  if (/^[1-9]\d{12}$/.test(text)) return Number(text)
  return null
}

/** Offer conversion only for time-like columns with consistent timestamp-shaped values. */
export function isTimestampColumn(name: string, cells: readonly (ResultCell | undefined)[]): boolean {
  const normalized = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
  if (!/(?:^|_)(?:at|date|time|timestamp|epoch|ts)(?:_|$)/i.test(normalized)) return false
  const values = cells.filter((cell): cell is ResultCell => cell !== undefined && !cell.isNull)
  return values.length > 0 && values.every(cell => epochMillis(cell.text) !== null)
}

/** Format a Unix timestamp in the formatter's time zone; leave other values unchanged. */
export function displayTimestamp(text: string, formatter: Intl.DateTimeFormat): string {
  const millis = epochMillis(text)
  if (millis === null) return text
  const parts = new Map(formatter.formatToParts(millis).map(part => [part.type, part.value]))
  const dateTime = `${parts.get('year')}-${parts.get('month')}-${parts.get('day')} ${parts.get('hour')}:${parts.get('minute')}:${parts.get('second')}`
  return text.length === 13 ? `${dateTime}.${text.slice(-3)}` : dateTime
}

/** Use the browser time zone unless a caller supplies one. */
export function timestampFormatter(timeZone?: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  })
}
