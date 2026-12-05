import assert from "node:assert/strict"
import { access, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { createBashTool } from "../src/tools/bash.js"
import { createGrepTool } from "../src/tools/grep.js"

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

test("grep searches inside the workspace and rejects paths outside it", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-grep-"))
  const outside = await mkdtemp(path.join(os.tmpdir(), "repair-grep-out-"))
  try {
    await writeFile(path.join(workspace, "src.txt"), "alpha\nbeta needle\n")
    await writeFile(path.join(outside, "hidden.txt"), "outside-needle")
    const grep = createGrepTool(workspace)
    const found = await grep.execute({ pattern: "needle" })
    assert.equal(found.ok, true)
    assert.match(found.output, /src\.txt:2:beta needle/)
    assert.equal(found.output.includes("outside-needle"), false)

    const escaped = await grep.execute({ pattern: "outside-needle", path: path.relative(workspace, outside) })
    assert.equal(escaped.denied, true)
    assert.equal(escaped.reason, "path_escape")
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test("bash can write inside the workspace", { timeout: 20_000 }, async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-bash-"))
  try {
    const result = await createBashTool(workspace).execute({ command: "echo hi > inside.txt && cat inside.txt" })
    assert.equal(result.ok, true, result.output)
    assert.match(result.output, /hi/)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test("bash cannot read or write a sibling directory", { timeout: 20_000 }, async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-bash-"))
  const outside = await mkdtemp(path.join(os.tmpdir(), "repair-bash-out-"))
  try {
    const secret = path.join(outside, "secret.txt")
    const escaped = path.join(outside, "escaped.txt")
    await writeFile(secret, "super-secret-token")

    const bash = createBashTool(workspace)
    const read = await bash.execute({ command: `cat ${shellQuote(secret)}` })
    assert.equal(read.ok, false, read.output)
    assert.equal(read.output.includes("super-secret-token"), false)

    const write = await bash.execute({ command: `echo pwned > ${shellQuote(escaped)}` })
    assert.equal(write.ok, false, write.output)
    await assert.rejects(access(escaped))
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test("bash keeps a failing command's exit code through a pipe", { timeout: 20_000 }, async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-bash-pipe-"))
  try {
    const result = await createBashTool(workspace).execute({
      command: "node --test missing.test.js 2>&1 | tail -5"
    })
    assert.equal(result.ok, false, result.output)
    assert.notEqual(result.exitCode, 0)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test("bash can run node --test inside the workspace", { timeout: 20_000 }, async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-bash-node-"))
  try {
    await writeFile(
      path.join(workspace, "sample.test.js"),
      "import test from 'node:test'\nimport assert from 'node:assert/strict'\ntest('ok', () => { assert.equal(1 + 1, 2) })\n"
    )
    const result = await createBashTool(workspace).execute({ command: "node --test sample.test.js" })
    assert.equal(result.ok, true, result.output)
    assert.match(result.output, /pass/)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test("bash rejects file reads before execution and still allows output trimming", () => {
  const bash = createBashTool("/tmp/repair-bash-policy")
  const rejected = [
    "cat package.json",
    "cat src/add.js src/add.test.js",
    'cat "src/add.js"',
    "/bin/cat src/add.js",
    "head -n 20 src/add.js",
    "tail -n 20 package.json",
    "less src/add.js",
    "find src -type f | sort; echo '---'; cat package.json",
    "cat < src/add.js"
  ]
  for (const command of rejected) {
    const result = bash.validate({ command })
    assert.equal(result.ok, false, command)
    if (result.ok) continue
    assert.equal(result.reason, "file_read", command)
    assert.match(result.output, /read_file/)
  }

  const allowed = ["ls -la", "find src -type f | sort", "npm test 2>&1 | tail -50", "npm test | head -20", "node --test src/add.test.js"]
  for (const command of allowed) {
    const result = bash.validate({ command })
    assert.equal(result.ok, true, command)
  }

  const quote = bash.validate({ command: "cat 'src/add.js" })
  assert.equal(quote.ok, false)
  if (!quote.ok) assert.equal(quote.reason, "invalid_args")
})
