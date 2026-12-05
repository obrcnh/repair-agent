import { readFileSync, statSync, writeFileSync } from "node:fs"
import type { Tool, ToolResult, ToolValidation } from "../types.js"
import { WorkspacePathError, resolveInside } from "../workspace.js"
import { objectArgs, requiredString } from "./args.js"

const MAX_BYTES = 1_000_000

export function createEditFileTool(workspace: string): Tool {
  return {
    name: "edit_file",
    description:
      "Replace one exact snippet in an existing UTF-8 file inside the workspace. The snippet must occur once. Use write_file to create a file or replace its entire contents.",
    risk: "write",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        path: { type: "string", description: "File path relative to the workspace." },
        old_string: { type: "string", description: "Exact snippet to replace. It must occur once." },
        new_string: { type: "string", description: "Replacement snippet. May be empty." }
      },
      required: ["path", "old_string", "new_string"]
    },
    validate(args): ToolValidation {
      const parsed = editArgs(args)
      if (!parsed.ok) return parsed
      const located = locate(workspace, parsed.value)
      if (!located.ok) return located
      return {
        ok: true,
        input: {
          path: parsed.value.filePath,
          old_string: parsed.value.oldString,
          new_string: parsed.value.newString,
          absolute: located.absolute,
          content: located.content
        }
      }
    },
    async execute(args): Promise<ToolResult> {
      const parsed = editArgs(args)
      if (!parsed.ok) return { ok: false, output: parsed.output, reason: parsed.reason }
      const located = locate(workspace, parsed.value)
      if (!located.ok) return { ok: false, output: located.output, reason: located.reason, denied: located.reason === "path_escape" }
      const next = located.content.replace(parsed.value.oldString, parsed.value.newString)
      writeFileSync(located.absolute, next, "utf8")
      return {
        ok: true,
        output: `edited ${parsed.value.filePath} (${Buffer.byteLength(located.content)} -> ${Buffer.byteLength(next)} bytes)`,
        exitCode: null
      }
    }
  }
}

interface EditInput {
  filePath: string
  oldString: string
  newString: string
}

function editArgs(args: unknown): { ok: true; value: EditInput } | { ok: false; reason: string; output: string } {
  const parsed = objectArgs(args)
  const filePath = parsed === undefined ? undefined : requiredString(parsed, "path")
  const oldString = parsed === undefined ? undefined : requiredString(parsed, "old_string")
  const newString = parsed === undefined ? undefined : stringArg(parsed.new_string)
  if (parsed === undefined || filePath === undefined || oldString === undefined || newString === undefined) {
    return { ok: false, reason: "invalid_args", output: "edit_file requires a string path, a non-empty old_string, and a string new_string." }
  }
  if (oldString === newString) {
    return { ok: false, reason: "invalid_args", output: "old_string and new_string are the same." }
  }
  if (Buffer.byteLength(newString) > MAX_BYTES) {
    return { ok: false, reason: "invalid_args", output: `new_string is larger than ${MAX_BYTES} bytes.` }
  }
  return { ok: true, value: { filePath, oldString, newString } }
}

function locate(
  workspace: string,
  input: EditInput
): { ok: true; absolute: string; content: string } | { ok: false; reason: string; output: string } {
  let absolute: string
  try {
    absolute = resolveInside(workspace, input.filePath)
  } catch (error) {
    if (error instanceof WorkspacePathError) return { ok: false, reason: "path_escape", output: error.message }
    throw error
  }

  let content: string
  try {
    if (statSync(absolute).isDirectory()) {
      return { ok: false, reason: "invalid_args", output: `Not a file: ${input.filePath}` }
    }
    content = readFileSync(absolute, "utf8")
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === "ENOENT") return { ok: false, reason: "not_found", output: `No such file: ${input.filePath}` }
    return { ok: false, reason: "invalid_args", output: `Cannot edit ${input.filePath}: ${(error as Error).message}` }
  }

  const count = countOccurrences(content, input.oldString)
  if (count === 0) return { ok: false, reason: "not_found", output: `old_string was not found in ${input.filePath}.` }
  if (count > 1) {
    return { ok: false, reason: "ambiguous", output: `old_string occurs ${count} times in ${input.filePath}. Provide a longer unique snippet.` }
  }
  return { ok: true, absolute, content }
}

function countOccurrences(text: string, needle: string): number {
  let count = 0
  let from = 0
  while (from <= text.length) {
    const found = text.indexOf(needle, from)
    if (found === -1) return count
    count += 1
    from = found + needle.length
  }
  return count
}

function stringArg(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  return value
}
