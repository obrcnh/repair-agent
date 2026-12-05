export const DEFAULT_TOOL_OUTPUT_LIMIT = 8_000

export interface Truncation {
  text: string
  truncated: boolean
  originalLength: number
}

export function truncateOutput(text: string, limit = DEFAULT_TOOL_OUTPUT_LIMIT): Truncation {
  if (text.length <= limit) {
    return { text, truncated: false, originalLength: text.length }
  }

  const marker = "\n...[truncated]...\n"
  if (marker.length >= limit) {
    return { text: text.slice(0, limit), truncated: true, originalLength: text.length }
  }
  const budget = limit - marker.length
  const headLength = Math.ceil(budget * 0.7)
  const tailLength = budget - headLength
  const head = text.slice(0, headLength)
  const tail = tailLength > 0 ? text.slice(text.length - tailLength) : ""
  return {
    text: `${head}${marker}${tail}`,
    truncated: true,
    originalLength: text.length
  }
}
