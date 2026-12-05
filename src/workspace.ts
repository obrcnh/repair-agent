import { lstatSync, realpathSync } from "node:fs"
import path from "node:path"

export class WorkspacePathError extends Error {
  readonly code = "path_escape"

  constructor(userPath: string) {
    super(`Path escapes the workspace: ${userPath}`)
    this.name = "WorkspacePathError"
  }
}

export function realWorkspace(workspace: string): string {
  return realpathSync(workspace)
}

export function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target)
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))
}

export function resolveInside(workspace: string, userPath: string): string {
  if (typeof userPath !== "string" || userPath.length === 0 || userPath.includes("\0")) {
    throw new WorkspacePathError(String(userPath))
  }

  const root = realWorkspace(workspace)
  const absolute = path.resolve(root, userPath)
  if (!isInside(root, absolute)) {
    throw new WorkspacePathError(userPath)
  }

  const relative = path.relative(root, absolute)
  if (relative === "") return root

  const parts = relative.split(path.sep)
  let current = root
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]
    if (part === undefined) continue
    const next = path.join(current, part)
    try {
      lstatSync(next)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === "ENOENT") {
        return path.join(current, ...parts.slice(index))
      }
      throw error
    }

    const real = realpathSync(next)
    if (!isInside(root, real)) {
      throw new WorkspacePathError(userPath)
    }
    current = real
  }

  return current
}
