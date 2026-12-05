import { mkdirSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { Tool, ToolResult, ToolValidation } from "../types.js"
import { WorkspacePathError, resolveInside } from "../workspace.js"
import { objectArgs, requiredString } from "./args.js"

const MAX_BYTES = 1_000_000

export function createWriteFileTool(workspace: string): Tool {
  return {
    name: "write_file",
    description: "Create or overwrite a UTF-8 text file inside the workspace. Paths outside the workspace are rejected before the file is written.",
    risk: "write",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        path: { type: "string", description: "File path relative to the workspace." },
        content: { type: "string", description: "Full new file contents." }
      },
      required: ["path", "content"]
    },
    validate(args): ToolValidation {
      const parsed = objectArgs(args)
      const filePath = parsed === undefined ? undefined : requiredString(parsed, "path")
      const content = parsed === undefined ? undefined : contentArg(parsed.content)
      if (parsed === undefined || filePath === undefined || content === undefined) {
        return { ok: false, reason: "invalid_args", output: "write_file requires a string path and string content." }
      }
      if (Buffer.byteLength(content) > MAX_BYTES) {
        return { ok: false, reason: "invalid_args", output: `content is larger than ${MAX_BYTES} bytes.` }
      }

      let absolute: string
      try {
        absolute = resolveInside(workspace, filePath)
      } catch (error) {
        if (error instanceof WorkspacePathError) {
          return { ok: false, reason: "path_escape", output: error.message }
        }
        throw error
      }

      try {
        if (statSync(absolute).isDirectory()) {
          return { ok: false, reason: "invalid_args", output: `Not a file: ${filePath}` }
        }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code !== "ENOENT") {
          return { ok: false, reason: "invalid_args", output: `Cannot write ${filePath}: ${(error as Error).message}` }
        }
      }

      return { ok: true, input: { path: filePath, absolute, content } }
    },
    async execute(args): Promise<ToolResult> {
      const parsed = objectArgs(args)
      const filePath = parsed === undefined ? undefined : requiredString(parsed, "path")
      const content = parsed === undefined ? undefined : contentArg(parsed.content)
      if (parsed === undefined || filePath === undefined || content === undefined) {
        return { ok: false, output: "write_file requires a string path and string content.", reason: "invalid_args" }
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

      mkdirSync(path.dirname(absolute), { recursive: true })
      writeFileSync(absolute, content, "utf8")
      return {
        ok: true,
        output: `wrote ${filePath} (${Buffer.byteLength(content)} bytes)`,
        exitCode: null
      }
    }
  }
}

function contentArg(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  return value
}
