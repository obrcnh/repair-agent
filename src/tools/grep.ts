import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import type { Tool, ToolResult } from "../types.js"
import { WorkspacePathError, isInside, realWorkspace, resolveInside } from "../workspace.js"
import { objectArgs, requiredString } from "./args.js"

const MAX_FILE_BYTES = 1_000_000
const MAX_MATCHES = 50
const MAX_FILES = 2_000
const SKIP_DIRECTORIES = new Set(["node_modules", ".git", "dist", ".tmp", "runs"])

export function createGrepTool(workspace: string): Tool {
  return {
    name: "grep",
    description: "Search UTF-8 text files inside the workspace. The pattern is a JavaScript regular expression.",
    risk: "read",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        pattern: { type: "string", description: "JavaScript regular expression." },
        path: { type: "string", description: "File or directory relative to the workspace. Defaults to the workspace root." }
      },
      required: ["pattern"]
    },
    validate(args) {
      const parsed = objectArgs(args)
      const pattern = parsed === undefined ? undefined : requiredString(parsed, "pattern")
      if (parsed === undefined || pattern === undefined) {
        return { ok: false as const, reason: "invalid_args", output: "grep requires a string pattern." }
      }
      if (pattern.length > 200) {
        return { ok: false as const, reason: "invalid_args", output: "pattern is longer than 200 characters." }
      }
      try {
        new RegExp(pattern)
      } catch (error) {
        return {
          ok: false as const,
          reason: "invalid_args",
          output: `Invalid regular expression: ${(error as Error).message}`
        }
      }
      return { ok: true as const, input: parsed }
    },
    async execute(args): Promise<ToolResult> {
      const parsed = objectArgs(args)
      const pattern = parsed === undefined ? undefined : requiredString(parsed, "pattern")
      if (parsed === undefined || pattern === undefined) {
        return { ok: false, output: "grep requires a string pattern.", reason: "invalid_args" }
      }

      let expression: RegExp
      try {
        expression = new RegExp(pattern)
      } catch (error) {
        return { ok: false, output: `Invalid regular expression: ${(error as Error).message}`, reason: "invalid_args" }
      }

      const start = typeof parsed.path === "string" && parsed.path.trim() !== "" ? parsed.path : "."
      let absolute: string
      try {
        absolute = resolveInside(workspace, start)
      } catch (error) {
        if (error instanceof WorkspacePathError) {
          return { ok: false, denied: true, reason: "path_escape", output: error.message }
        }
        throw error
      }

      const root = realWorkspace(workspace)
      const files: string[] = []
      try {
        collectFiles(absolute, root, files)
      } catch (error) {
        return { ok: false, output: `Cannot search ${start}: ${(error as Error).message}` }
      }

      const matches: string[] = []
      for (const file of files) {
        if (matches.length >= MAX_MATCHES) break
        const info = statSync(file)
        if (info.size > MAX_FILE_BYTES) continue
        const buffer = readFileSync(file)
        if (buffer.includes(0)) continue
        const lines = buffer.toString("utf8").split("\n")
        for (let index = 0; index < lines.length; index += 1) {
          const line = lines[index] ?? ""
          expression.lastIndex = 0
          if (!expression.test(line)) continue
          matches.push(`${path.relative(root, file)}:${index + 1}:${line}`)
          if (matches.length >= MAX_MATCHES) break
        }
      }

      if (matches.length === 0) return { ok: true, output: "No matches." }
      const suffix = matches.length >= MAX_MATCHES ? "\n...[match limit reached]" : ""
      return { ok: true, output: `${matches.join("\n")}${suffix}` }
    }
  }
}

function collectFiles(start: string, root: string, files: string[]): void {
  if (!isInside(root, start)) return
  const info = statSync(start)
  if (info.isFile()) {
    files.push(start)
    return
  }
  if (!info.isDirectory()) return
  walk(start, root, files, new Set<string>())
}

function walk(directory: string, root: string, files: string[], seen: Set<string>): void {
  if (files.length >= MAX_FILES) return
  if (seen.has(directory)) return
  seen.add(directory)
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (SKIP_DIRECTORIES.has(entry.name)) continue
    const full = path.join(directory, entry.name)
    if (entry.isSymbolicLink()) {
      let target: string
      try {
        target = resolveInside(root, path.relative(root, full))
      } catch {
        continue
      }
      if (!isInside(root, target) || seen.has(target)) continue
      const targetInfo = statSync(target)
      if (targetInfo.isDirectory()) walk(target, root, files, seen)
      else if (targetInfo.isFile()) files.push(target)
      continue
    }
    if (entry.isDirectory()) {
      walk(full, root, files, seen)
    } else if (entry.isFile()) {
      files.push(full)
    }
    if (files.length >= MAX_FILES) return
  }
}
