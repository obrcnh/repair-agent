import { mkdirSync } from "node:fs"
import path from "node:path"
import type { Tool, ToolResult } from "../types.js"
import { runInWorkspace } from "../sandbox.js"
import { objectArgs, optionalNumber, requiredString } from "./args.js"
import { fileReadRejection } from "./bash-read.js"

const DEFAULT_TIMEOUT_MS = 30_000
const MAX_COMMAND_CHARS = 20_000

export function createBashTool(workspace: string): Tool {
  return {
    name: "bash",
    description:
      "Run a shell command with the workspace as the current directory. The process cannot read or write outside the workspace. Network is disabled. Do not read files with cat, head, tail, less, more, or bat; use read_file. head and tail may only trim another command's output.",
    risk: "exec",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        command: { type: "string", description: "Shell command to run inside the workspace." },
        timeoutMs: { type: "number", description: "Timeout in milliseconds, from 1000 to 120000. Defaults to 30000." }
      },
      required: ["command"]
    },
    validate(args) {
      const parsed = objectArgs(args)
      const command = parsed === undefined ? undefined : requiredString(parsed, "command")
      if (parsed === undefined || command === undefined) {
        return { ok: false as const, reason: "invalid_args", output: "bash requires a string command." }
      }
      if (command.length > MAX_COMMAND_CHARS) {
        return { ok: false as const, reason: "invalid_args", output: "command is too long." }
      }
      const fileRead = rejectFileRead(command)
      if (fileRead !== undefined) return fileRead
      return { ok: true as const, input: parsed }
    },
    async execute(args): Promise<ToolResult> {
      const parsed = objectArgs(args)
      const command = parsed === undefined ? undefined : requiredString(parsed, "command")
      if (parsed === undefined || command === undefined) {
        return { ok: false, output: "bash requires a string command.", reason: "invalid_args", exitCode: null }
      }

      mkdirSync(path.join(workspace, ".tmp"), { recursive: true })
      const timeoutMs = clampTimeout(optionalNumber(parsed, "timeoutMs"))
      const result = await runInWorkspace({ workspace, command, timeoutMs })
      const output = formatResult(result)
      if (result.timedOut) {
        return { ok: false, output, exitCode: result.exitCode, reason: "timeout" }
      }
      return { ok: result.exitCode === 0, output, exitCode: result.exitCode }
    }
  }
}

function rejectFileRead(command: string): { ok: false; reason: string; output: string } | undefined {
  try {
    const output = fileReadRejection(command)
    if (output === undefined) return undefined
    return { ok: false, reason: "file_read", output }
  } catch {
    return { ok: false, reason: "invalid_args", output: "bash command has an unclosed quote." }
  }
}

function clampTimeout(value: number | undefined): number {
  if (value === undefined) return DEFAULT_TIMEOUT_MS
  return Math.min(120_000, Math.max(1_000, Math.floor(value)))
}

function formatResult(result: {
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  capped: boolean
}): string {
  return [
    `exit_code: ${result.exitCode === null ? "null" : String(result.exitCode)}`,
    `timed_out: ${result.timedOut}`,
    "--- stdout ---",
    result.stdout,
    "--- stderr ---",
    result.stderr
  ].join("\n")
}
