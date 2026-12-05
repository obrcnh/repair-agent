import { bashCommand, isTestCommand } from "./capabilities.js"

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

export function projectToolOutput(options: { name: string; input: unknown; output: string; limit?: number }): Truncation {
  const limit = options.limit ?? DEFAULT_TOOL_OUTPUT_LIMIT
  if (options.output.length <= limit) {
    return { text: options.output, truncated: false, originalLength: options.output.length }
  }
  const command = bashCommand(options.input)
  if (options.name === "bash" && command !== undefined && isTestCommand(command)) {
    const text = summarizeTestFailure(options.output, limit)
    return { text, truncated: true, originalLength: options.output.length }
  }
  return truncateOutput(options.output, limit)
}

function summarizeTestFailure(output: string, limit: number): string {
  const lines = output.split("\n")
  const interesting = new Set<number>()
  for (let index = 0; index < Math.min(lines.length, 4); index += 1) {
    if (/^(?:exit_code:|timed_out:|--- stdout ---|--- stderr ---)/.test(lines[index] ?? "")) interesting.add(index)
  }
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ""
    if (isRunnerCount(line)) {
      interesting.add(index)
      continue
    }
    if (!isFailureAnchor(line)) continue
    const end = Math.min(lines.length, index + 20)
    for (let cursor = index; cursor < end; cursor += 1) {
      const row = lines[cursor] ?? ""
      if (cursor > index && /^row \d+/.test(row)) break
      interesting.add(cursor)
    }
  }

  const picked = [...interesting].sort((left, right) => left - right)
  const parts: string[] = []
  let previous = -1
  for (const index of picked) {
    if (previous >= 0 && index > previous + 1) parts.push("...")
    parts.push(lines[index] ?? "")
    previous = index
  }
  const intro =
    picked.length === 0
      ? `失败摘要：原文 ${output.length} 字符，没有识别到断言块，保留输出末尾。`
      : `失败摘要：原文 ${output.length} 字符，这里只保留失败位置和测试计数。`
  const body = picked.length === 0 ? truncateOutput(output, Math.max(1, limit - intro.length - 1)).text : parts.join("\n")
  const text = `${intro}\n${body}`
  return text.length <= limit ? text : truncateOutput(text, limit).text
}

function isFailureAnchor(line: string): boolean {
  return /✖/.test(line) || /AssertionError/.test(line) || /^not ok /.test(line) || /^# fail /.test(line) || /Expected values/.test(line)
}

function isRunnerCount(line: string): boolean {
  return /^ℹ (?:tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) /.test(line) || /^# (?:tests|pass|fail|todo|duration_ms) /.test(line)
}
