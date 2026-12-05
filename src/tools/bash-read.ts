import path from "node:path"

const READERS = new Set(["cat", "head", "tail", "less", "more", "bat"])
const VALUE_FLAGS = new Set(["-n", "-c", "--lines", "--bytes"])

class ShellParseError extends Error {}

export function fileReadRejection(command: string): string | undefined {
  const words: string[][] = [[]]
  const tokens = lex(command)
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token === undefined) continue
    if (token.kind === "op") {
      words.push([])
      continue
    }
    if (token.kind === "redir") {
      if (isHeredoc(token.value) || isDup(token.value) || isOutputRedir(token.value)) {
        if (tokens[index + 1]?.kind === "word") index += 1
        continue
      }
      if (isInputFileRedir(token.value)) {
        const target = tokens[index + 1]
        const file = target?.kind === "word" ? target.value : "文件"
        return `bash 不能用 < 读取文件：${file}。请改用 read_file。`
      }
      continue
    }
    words.at(-1)?.push(token.value)
  }

  for (const segment of words) {
    const files = filesReadBy(segment)
    if (files.length > 0) return `bash 不能读取文件内容：${files.join("、")}。请改用 read_file。`
  }
  return undefined
}

function filesReadBy(words: string[]): string[] {
  let index = 0
  while (index < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index] ?? "")) index += 1
  const command = words[index]
  if (command === undefined) return []
  index += 1
  let name = path.basename(command)
  if ((name === "command" || name === "builtin") && words[index] !== undefined) {
    name = path.basename(words[index] ?? "")
    index += 1
  }
  if (!READERS.has(name)) return []
  return operands(name, words.slice(index))
}

function operands(name: string, args: string[]): string[] {
  const files: string[] = []
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index] ?? ""
    if (token === "--") {
      for (const rest of args.slice(index + 1)) {
        if (rest !== "-") files.push(rest)
      }
      return files
    }
    if (token === "-") continue
    if (token.startsWith("-")) {
      const next = args[index + 1]
      if (VALUE_FLAGS.has(token) && (name === "head" || name === "tail") && next !== undefined && /^-?\d+$/.test(next)) {
        index += 1
      }
      continue
    }
    files.push(token)
  }
  return files
}

type LexToken = { kind: "word"; value: string } | { kind: "op"; value: string } | { kind: "redir"; value: string }

function lex(input: string): LexToken[] {
  const tokens: LexToken[] = []
  let index = 0
  while (index < input.length) {
    const current = input[index]
    if (current === " " || current === "\t" || current === "\r") {
      index += 1
      continue
    }
    if (current === "\n") {
      tokens.push({ kind: "op", value: "\n" })
      index += 1
      continue
    }
    if (current === "#") {
      while (index < input.length && input[index] !== "\n") index += 1
      continue
    }
    const operator = readOperator(input, index)
    if (operator !== undefined) {
      tokens.push(operator.token)
      index = operator.next
      continue
    }
    const word = readWord(input, index)
    tokens.push({ kind: "word", value: word.value })
    index = word.next
  }
  return tokens
}

function readOperator(input: string, start: number): { token: LexToken; next: number } | undefined {
  let cursor = start
  while (cursor < input.length && /[0-9]/.test(input[cursor] ?? "")) cursor += 1
  const fd = input.slice(start, cursor)
  const rest = input.slice(cursor)
  const attached = fd !== "" && (rest.startsWith("<") || rest.startsWith(">"))
  if (fd !== "" && !attached) return undefined
  const from = attached ? cursor : start
  const source = input.slice(from)
  const operators = attached
    ? ["<<<", "<<-", "<<", ">>", "<&", ">&", "<>", "<", ">"]
    : ["<<<", "<<-", "<<", ">>", "<&", ">&", "&>", "<>", "&&", "||", "|&", "|", ";", "&", "<", ">"]
  const op = operators.find((candidate) => source.startsWith(candidate))
  if (op === undefined) return undefined
  const value = `${attached ? fd : ""}${op}`
  const kind = op === "&&" || op === "||" || op === "|" || op === "|&" || op === ";" || op === "&" || op === "\n" ? "op" : "redir"
  return { token: { kind, value }, next: from + op.length }
}

function readWord(input: string, start: number): { value: string; next: number } {
  let index = start
  let value = ""
  while (index < input.length) {
    const current = input[index]
    if (current === undefined || current === " " || current === "\t" || current === "\n" || current === "\r" || current === "|" || current === ";" || current === "&" || current === "<" || current === ">" || current === "#") {
      break
    }
    if (current === "'") {
      index += 1
      const close = input.indexOf("'", index)
      if (close === -1) throw new ShellParseError("unclosed quote")
      value += input.slice(index, close)
      index = close + 1
      continue
    }
    if (current === '"') {
      index += 1
      while (index < input.length && input[index] !== '"') {
        if (input[index] === "\\" && index + 1 < input.length) {
          const next = input[index + 1]
          if (next === "$" || next === "`" || next === '"' || next === "\\" || next === "\n") {
            if (next !== "\n") value += next
            index += 2
            continue
          }
        }
        value += input[index]
        index += 1
      }
      if (index >= input.length) throw new ShellParseError("unclosed quote")
      index += 1
      continue
    }
    if (current === "\\") {
      if (index + 1 >= input.length) throw new ShellParseError("trailing escape")
      value += input[index + 1]
      index += 2
      continue
    }
    value += current
    index += 1
  }
  if (index === start) throw new ShellParseError("empty word")
  return { value, next: index }
}

function isInputFileRedir(op: string): boolean {
  return /^[0-9]*<$/.test(op) || /^[0-9]*<>$/.test(op)
}

function isHeredoc(op: string): boolean {
  return /^[0-9]*<<<$/.test(op) || /^[0-9]*<<-?$/.test(op)
}

function isDup(op: string): boolean {
  return /^[0-9]*[<>]&$/.test(op)
}

function isOutputRedir(op: string): boolean {
  return op === "&>" || /^[0-9]*>>?$/.test(op)
}
