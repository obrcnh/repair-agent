import assert from "node:assert/strict"
import test from "node:test"
import type { AgentEvent } from "../src/types.js"
import { verifyRepair } from "../src/verify.js"

test("verifyRepair requires a passing test after the last write", () => {
  assert.equal(verifyRepair([]).ok, false)
  assert.match(verifyRepair([]).output, /还没有一次跑完的测试/)
  assert.equal(verifyRepair(bash("npm test", false)).ok, false)
  assert.match(verifyRepair(bash("npm test", false)).output, /没有通过/)
  assert.equal(verifyRepair(bash("ls", false)).ok, false)
  assert.equal(verifyRepair(bash("npm test", true)).ok, true)
  assert.equal(verifyRepair([...bash("npm test", true), ...write("a.js")]).ok, false)
  assert.equal(verifyRepair([...bash("npm test", true), ...edited("ledger.js")]).ok, false)
  assert.match(verifyRepair([...bash("npm test", true), ...write("a.js")]).output, /又写过文件/)
  assert.equal(verifyRepair([...bash("npm test", false), ...write("a.js"), ...bash("npm test", true, 2)]).ok, true)
  assert.equal(verifyRepair(bash("node --test src/add.test.js", true)).ok, true)
})

function bash(command: string, ok: boolean, step = 1): AgentEvent[] {
  return [
    {
      type: "model.tool.intent",
      runId: "r",
      step,
      intentId: `bash-${step}`,
      name: "bash",
      input: { command },
      providerRef: { provider: "scripted", rawId: `call-${step}` }
    },
    {
      type: "execution.finished",
      runId: "r",
      step,
      intentId: `bash-${step}`,
      name: "bash",
      ok,
      exitCode: ok ? 0 : 1,
      output: ok ? "pass" : "fail"
    }
  ]
}

function edited(filePath: string): AgentEvent[] {
  return [
    {
      type: "execution.finished",
      runId: "r",
      step: 4,
      intentId: "edit-1",
      name: "edit_file",
      ok: true,
      exitCode: null,
      output: `edited ${filePath}`
    }
  ]
}

function write(filePath: string): AgentEvent[] {
  return [
    {
      type: "model.tool.intent",
      runId: "r",
      step: 3,
      intentId: "write-1",
      name: "write_file",
      input: { path: filePath, content: "x" },
      providerRef: { provider: "scripted", rawId: "call-write" }
    },
    {
      type: "execution.finished",
      runId: "r",
      step: 3,
      intentId: "write-1",
      name: "write_file",
      ok: true,
      exitCode: null,
      output: `wrote ${filePath}`
    }
  ]
}
