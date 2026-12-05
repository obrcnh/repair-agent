import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { createEditFileTool } from "../src/tools/edit.js"

test("edit_file replaces one snippet and records the new bytes", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-edit-"))
  try {
    await writeFile(path.join(workspace, "ledger.js"), "export function lineAmount(qty, unitPrice) {\n  return qty * unitPrice - 1\n}\n")
    const edit = createEditFileTool(workspace)
    const validated = edit.validate({
      path: "ledger.js",
      old_string: "return qty * unitPrice - 1",
      new_string: "return qty * unitPrice"
    })
    assert.equal(validated.ok, true)
    if (!validated.ok) return
    const result = await edit.execute(validated.input)
    assert.equal(result.ok, true)
    assert.equal(
      await readFile(path.join(workspace, "ledger.js"), "utf8"),
      "export function lineAmount(qty, unitPrice) {\n  return qty * unitPrice\n}\n"
    )
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test("edit_file rejects a missing or repeated snippet before writing", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-edit-"))
  try {
    const file = path.join(workspace, "ledger.js")
    const original = "const value = 1\nconst value = 1\n"
    await writeFile(file, original)
    const edit = createEditFileTool(workspace)
    const missing = edit.validate({ path: "ledger.js", old_string: "return qty * unitPrice - 1", new_string: "return qty * unitPrice" })
    assert.equal(missing.ok, false)
    if (!missing.ok) assert.equal(missing.reason, "not_found")
    const ambiguous = edit.validate({ path: "ledger.js", old_string: "const value = 1", new_string: "const value = 2" })
    assert.equal(ambiguous.ok, false)
    if (!ambiguous.ok) assert.equal(ambiguous.reason, "ambiguous")
    assert.equal(await readFile(file, "utf8"), original)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test("edit_file rejects a path outside the workspace before writing", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-edit-"))
  const outside = await mkdtemp(path.join(os.tmpdir(), "repair-edit-out-"))
  try {
    const target = path.join(outside, "escaped.js")
    await writeFile(target, "original")
    const edit = createEditFileTool(workspace)
    const validated = edit.validate({
      path: path.relative(workspace, target),
      old_string: "original",
      new_string: "changed"
    })
    assert.equal(validated.ok, false)
    if (!validated.ok) assert.equal(validated.reason, "path_escape")
    assert.equal(await readFile(target, "utf8"), "original")
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test("edit_file rejects a symlink that points outside the workspace", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-edit-"))
  const outside = await mkdtemp(path.join(os.tmpdir(), "repair-edit-out-"))
  try {
    const secret = path.join(outside, "secret.js")
    await writeFile(secret, "original")
    await symlink(secret, path.join(workspace, "link.js"))
    const edit = createEditFileTool(workspace)
    const validated = edit.validate({ path: "link.js", old_string: "original", new_string: "changed" })
    assert.equal(validated.ok, false)
    if (!validated.ok) assert.equal(validated.reason, "path_escape")
    assert.equal(await readFile(secret, "utf8"), "original")
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})
