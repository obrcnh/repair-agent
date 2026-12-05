import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { JsonlLog, readJsonl } from "../src/events.js"
import { toModelEvents } from "../src/provider.js"
import { createAgentRuntime } from "../src/runtime.js"
import { createWriteFileTool } from "../src/tools/write.js"
import type { ModelEvent, ModelMessage, ModelProvider, ModelTurn, Tool } from "../src/types.js"

class ScriptedProvider implements ModelProvider {
  id = "scripted"
  calls = 0

  constructor(private readonly turns: ModelTurn[]) {}

  async complete(input: { messages: ModelMessage[]; runId: string; step: number }): Promise<ModelEvent[]> {
    const turn = this.turns[this.calls]
    this.calls += 1
    return toModelEvents(turn ?? { text: "done", toolCalls: [] }, {
      runId: input.runId,
      step: input.step,
      provider: this.id
    })
  }
}

test("write_file creates a file inside the workspace and records write risk", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-write-"))
  const logDir = await mkdtemp(path.join(os.tmpdir(), "repair-write-log-"))
  try {
    const provider = new ScriptedProvider([
      failedTest,
      {
        text: "",
        toolCalls: [{ id: "call_write", name: "write_file", arguments: { path: "src/add.js", content: "export const add = 1\n" } }]
      },
      { text: "", toolCalls: [{ id: "call_retest", name: "bash", arguments: { command: "npm test" } }] },
      { text: "已写入", toolCalls: [] }
    ])
    const result = await createAgentRuntime({
      provider,
      workspace,
      tools: [failingBash([false, true]), createWriteFileTool(workspace)]
    }).run({
      message: "写入 add.js",
      log: new JsonlLog(path.join(logDir, "events.jsonl")),
      runId: "write-1"
    })

    assert.equal(result.reason, "completed")
    assert.equal(await readFile(path.join(workspace, "src/add.js"), "utf8"), "export const add = 1\n")
    const records = readJsonl(path.join(logDir, "events.jsonl"))
    const approved = records.find((record) => record.event.type === "intent.approved" && record.event.name === "write_file")
    assert.ok(approved)
    if (approved.event.type !== "intent.approved") return
    assert.equal(approved.event.risk, "write")
    assert.equal(records.some((record) => record.event.type === "execution.started"), true)
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(logDir, { recursive: true, force: true })
  }
})

test("write_file rejects a path outside the workspace before execution", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-write-"))
  const outside = await mkdtemp(path.join(os.tmpdir(), "repair-write-out-"))
  const logDir = await mkdtemp(path.join(os.tmpdir(), "repair-write-log-"))
  try {
    const target = path.join(outside, "escaped.txt")
    const provider = new ScriptedProvider([
      failedTest,
      {
        text: "",
        toolCalls: [{
          id: "call_escape",
          name: "write_file",
          arguments: { path: path.relative(workspace, target), content: "nope" }
        }]
      },
      { text: "被拒绝了", toolCalls: [] }
    ])
    await createAgentRuntime({
      provider,
      workspace,
      tools: [failingBash(), createWriteFileTool(workspace)]
    }).run({
      message: "写到目录外",
      log: new JsonlLog(path.join(logDir, "events.jsonl")),
      maxSteps: 3,
      runId: "write-2"
    })

    const records = readJsonl(path.join(logDir, "events.jsonl"))
    assert.equal(records.some((record) => record.event.type === "intent.approved" && record.event.name === "write_file"), false)
    assert.equal(records.some((record) => record.event.type === "execution.started" && record.event.name === "write_file"), false)
    const rejected = records.find((record) => record.event.type === "intent.rejected" && record.event.name === "write_file")
    assert.ok(rejected)
    if (rejected.event.type !== "intent.rejected") return
    assert.equal(rejected.event.reason, "path_escape")
    await assert.rejects(readFile(target, "utf8"))
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
    await rm(logDir, { recursive: true, force: true })
  }
})

test("write_file rejects a symlink that points outside the workspace", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-write-"))
  const outside = await mkdtemp(path.join(os.tmpdir(), "repair-write-out-"))
  const logDir = await mkdtemp(path.join(os.tmpdir(), "repair-write-log-"))
  try {
    const secret = path.join(outside, "secret.txt")
    await writeFile(secret, "original")
    await symlink(secret, path.join(workspace, "link.txt"))
    const provider = new ScriptedProvider([
      failedTest,
      {
        text: "",
        toolCalls: [{ id: "call_link", name: "write_file", arguments: { path: "link.txt", content: "replaced" } }]
      },
      { text: "被拒绝了", toolCalls: [] }
    ])
    await createAgentRuntime({
      provider,
      workspace,
      tools: [failingBash(), createWriteFileTool(workspace)]
    }).run({
      message: "通过符号链接写文件",
      log: new JsonlLog(path.join(logDir, "events.jsonl")),
      maxSteps: 3,
      runId: "write-3"
    })

    const records = readJsonl(path.join(logDir, "events.jsonl"))
    assert.equal(records.some((record) => record.event.type === "execution.started" && record.event.name === "write_file"), false)
    assert.equal(await readFile(secret, "utf8"), "original")
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
    await rm(logDir, { recursive: true, force: true })
  }
})

const failedTest: ModelTurn = {
  text: "",
  toolCalls: [{ id: "call_test", name: "bash", arguments: { command: "npm test" } }]
}

function failingBash(results: boolean[] = [false]): Tool {
  let index = 0
  return {
    name: "bash",
    description: "bash",
    risk: "exec",
    parameters: { type: "object", properties: { command: { type: "string" } }, additionalProperties: false },
    validate(args) {
      return { ok: true, input: args }
    },
    async execute() {
      const ok = results[Math.min(index, results.length - 1)] ?? false
      index += 1
      return { ok, output: ok ? "pass" : "fail", exitCode: ok ? 0 : 1 }
    }
  }
}
