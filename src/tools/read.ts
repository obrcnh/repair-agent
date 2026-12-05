import { readFileSync, statSync } from "node:fs"
import path from "node:path"
import type { Tool, ToolResult } from "../types.js"
import { WorkspacePathError, resolveInside } from "../workspace.js"
import { objectArgs, optionalNumber, requiredString } from "./args.js"

const MAX_BYTES = 1_000_000
const DEFAULT_LINE_LIMIT = 400

export function createReadFileTool(workspace: string): Tool {
  return {
    name: "read_file",
    description: "Read a UTF-8 text file inside the workspace. Paths are relative to the workspace.",
    risk: "read",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        path: { type: "string", description: "File path relative to the workspace." },
        offset: { type: "number", description: "1-based line number to start from." },
        limit: { type: "number", description: "Maximum number of lines to return. Defaults to 400." }
      },
      required: ["path"]
    },
    validate(args) {
      const parsed = objectArgs(args)
      const filePath = parsed === undefined ? undefined : requiredString(parsed, "path")
      if (parsed === undefined || filePath === undefined) {
        return { ok: false as const, reason: "invalid_args", output: "read_file requires a string path." }
      }
      return { ok: true as const, input: parsed }
    },
    async execute(args): Promise<ToolResult> {
      const parsed = objectArgs(args)
      const filePath = parsed === undefined ? undefined : requiredString(parsed, "path")
      if (parsed === undefined || filePath === undefined) {
        return { ok: false, output: "read_file requires a string path.", reason: "invalid_args" }
      }

      let absolute: string
      try {
        absolute = resolveInside(workspace, filePath)
      } catch (error) {
        if (error instanceof WorkspacePathError) {
          return { ok: false, denied: true, reason: "path_escape", output: error.message }
        }
        throw error
      }

      let info
      try {
        info = statSync(absolute)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === "ENOENT") return { ok: false, output: `File not found: ${filePath}` }
        return { ok: false, output: `Cannot read ${filePath}: ${(error as Error).message}` }
      }
      if (!info.isFile()) return { ok: false, output: `Not a file: ${filePath}` }
      if (info.size > MAX_BYTES) {
        return { ok: false, output: `File is larger than ${MAX_BYTES} bytes. Read a smaller range with offset and limit.` }
      }

      const text = readFileSync(absolute, "utf8")
      const lines = text.split("\n")
      const offset = Math.max(1, Math.floor(optionalNumber(parsed, "offset") ?? 1))
      const limit = Math.max(1, Math.floor(optionalNumber(parsed, "limit") ?? DEFAULT_LINE_LIMIT))
      const start = Math.min(offset - 1, lines.length)
      const slice = lines.slice(start, start + limit)
      const numbered = slice.map((line, index) => `${start + index + 1}|${line}`).join("\n")
      const shownFrom = lines.length === 0 ? 0 : start + 1
      const shownTo = start + slice.length
      return {
        ok: true,
        output: `path: ${path.relative(workspace, absolute) || filePath}\nlines: ${shownFrom}-${shownTo} of ${lines.length}\n\n${numbered}`
      }
    }
  }
}
