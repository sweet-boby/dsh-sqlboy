/** Format valid JSON for cell inspection by changing only whitespace between tokens. */
export function formatCellJson(text: string, columnType?: string): string | null {
  const source = text.trim()
  const typedJson = /^jsonb?(?:$|[\s(:])/i.test(columnType?.trim() ?? '')
  if (!source || source.length > 500_000) return null
  const container = isContainer(source)
  if (!typedJson && !container && !source.startsWith('"')) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch {
    return null // Invalid or truncated cells stay raw.
  }
  if (typeof parsed === 'string' && isContainer(parsed.trim())) {
    // DBX can return a JSON container wrapped in a JSON string.
    const inner = parsed.trim()
    try {
      JSON.parse(inner)
      return indentTokens(inner)
    } catch {
      return null // The wrapped container is not valid JSON.
    }
  }
  if (!typedJson && !container) return null
  return indentTokens(source)
}

function isContainer(source: string): boolean {
  return source.startsWith('{') || source.startsWith('[')
}

/** Split validated JSON into source tokens, leaving whitespace between ranges. */
function jsonTokens(source: string): Iterable<RegExpMatchArray> {
  return source.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{},:[\]]|[^\s{},:[\]"]+/g)
}

/** Classify validated, formatted JSON without changing its text. */
export function* cellJsonSegments(source: string): Iterable<{ text: string; kind: 'key' | 'string' | 'number' | 'literal' | null }> {
  let offset = 0
  for (const match of jsonTokens(source)) {
    const token = match[0]
    const start = match.index ?? offset
    if (start > offset) yield { text: source.slice(offset, start), kind: null }
    offset = start + token.length
    const kind = token.startsWith('"') ? (source[offset] === ':' ? 'key' : 'string')
      : /^[-0-9]/.test(token) ? 'number'
        : token === 'true' || token === 'false' || token === 'null' ? 'literal' : null
    yield { text: token, kind }
  }
  if (offset < source.length) yield { text: source.slice(offset), kind: null }
}

/** Render formatted JSON using text nodes and themeable syntax spans. */
export function highlightCellJson(source: string, document: Document): DocumentFragment {
  const fragment = document.createDocumentFragment()
  for (const { text, kind } of cellJsonSegments(source)) {
    if (kind === null) fragment.append(text)
    else {
      const span = document.createElement('span')
      span.className = `dsb-json-${kind}`
      span.textContent = text
      fragment.append(span)
    }
  }
  return fragment
}

function indentTokens(source: string): string | null {
  const output: string[] = []
  let last = ''
  let depth = 0
  for (const [token] of jsonTokens(source)) {
    if (token === '}' || token === ']') {
      depth--
      if (last !== '{' && last !== '[') output.push('\n', '  '.repeat(depth))
    } else if (last === '{' || last === '[' || last === ',') {
      output.push('\n', '  '.repeat(depth))
    } else if (last === ':') {
      output.push(' ')
    }
    output.push(token)
    if (token === '{' || token === '[') depth++
    if (depth > 64) return null
    last = token
  }
  return output.join('')
}
