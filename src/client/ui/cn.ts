/**
 * Join truthy CSS class names into a single space-delimited attribute value.
 *
 * @param parts - candidate class names or falsy values.
 * @returns normalized className string.
 */
export function cn(...parts: readonly (string | false | null | undefined)[]): string {
  return parts.filter((part): part is string => typeof part === 'string' && part.length > 0).join(' ')
}
