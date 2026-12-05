import assert from "node:assert/strict"
import { realpathSync } from "node:fs"
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { createReadFileTool } from "../src/tools/read.js"
import { isInside, resolveInside, WorkspacePathError } from "../src/workspace.js"

test("resolveInside keeps a relative file and rejects parents", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-ws-"))
  try {
    await writeFile(path.join(workspace, "note.txt"), "hello")
    const root = realpathSync(workspace)
    const resolved = resolveInside(workspace, "note.txt")
    assert.equal(isInside(root, resolved), true)
    assert.equal(resolved, path.join(root, "note.txt"))
    assert.throws(() => resolveInside(workspace, "../note.txt"), WorkspacePathError)
    assert.throws(() => resolveInside(workspace, "/etc/passwd"), WorkspacePathError)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test("read_file refuses a symlink that points outside the workspace", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-ws-"))
  const outside = await mkdtemp(path.join(os.tmpdir(), "repair-out-"))
  try {
    const secret = path.join(outside, "secret.txt")
    await writeFile(secret, "super-secret-token")
    await symlink(secret, path.join(workspace, "link.txt"))
    const result = await createReadFileTool(workspace).execute({ path: "link.txt" })
    assert.equal(result.denied, true)
    assert.equal(result.reason, "path_escape")
    assert.equal(result.output.includes("super-secret-token"), false)
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})
