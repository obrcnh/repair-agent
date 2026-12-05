import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { JsonlLog, readJsonl } from "../src/events.js"
import { toModelEvents } from "../src/provider.js"
import { createAgentRuntime } from "../src/runtime.js"
import { foldMessages } from "../src/state.js"
import { createReadFileTool } from "../src/tools/read.js"
import type { ModelEvent, ModelMessage, ModelProvider, ModelTurn, Tool } from "../src/types.js"

class ScriptedProvider implements ModelProvider {
  id = "scripted"
  calls = 0
  seen: ModelMessage[][] = []

  constructor(private readonly turns: ModelTurn[]) {}

  seenTools: string[][] = []

  async complete(input: { messages: ModelMessage[]; tools: { name: string }[]; runId: string; step: number }): Promise<ModelEvent[]> {
    this.seen.push(input.messages)
    this.seenTools.push(input.tools.map((tool) => tool.name))
    const turn = this.turns[this.calls]
    this.calls += 1
    return toModelEvents(turn ?? { text: "no more", toolCalls: [] }, {
      runId: input.runId,
      step: input.step,
      provider: this.id
    })
  }
}

test("runAgent executes a tool and records the loop in JSONL", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-loop-"))
  const logDir = await mkdtemp(path.join(os.tmpdir(), "repair-log-"))
  try {
    await writeFile(path.join(workspace, "hello.txt"), "hello\n")
    const log = new JsonlLog(path.join(logDir, "events.jsonl"))
    const provider = new ScriptedProvider([
      { text: "", toolCalls: [{ id: "call_read", name: "read_file", arguments: { path: "hello.txt" } }] },
      { text: "", toolCalls: [{ id: "call_test", name: "bash", arguments: { command: "npm test" } }] },
      { text: "文件里是 hello", toolCalls: [] }
    ])
    const executed: string[] = []
    const result = await createAgentRuntime({
      provider,
      workspace,
      tools: [createReadFileTool(workspace), stubTool("grep", "read", executed), stubTool("bash", "exec", executed), stubTool("write_file", "write", executed)]
    }).run({
      message: "读一下 hello.txt",
      log,
      runId: "run-1"
    })

    assert.equal(result.reason, "completed")
    assert.equal(result.text, "文件里是 hello")
    assert.equal(provider.calls, 3)
    const records = readJsonl(log.file)
    const events = records.map((record) => record.event.type)
    assert.deepEqual(events, [
      "run_started",
      "capabilities.visible",
      "model_requested",
      "model.tool.intent",
      "model.final",
      "intent.approved",
      "execution.started",
      "execution.finished",
      "observation.recorded",
      "capabilities.visible",
      "model_requested",
      "model.tool.intent",
      "model.final",
      "intent.approved",
      "execution.started",
      "execution.finished",
      "observation.recorded",
      "capabilities.visible",
      "model_requested",
      "model.text",
      "model.final",
      "verification.recorded",
      "run_finished"
    ])
    const visible = records.filter((record) => record.event.type === "capabilities.visible")
    assert.equal(visible.length, 3)
    if (visible[0]?.event.type !== "capabilities.visible") return
    assert.deepEqual(visible[0].event.names, ["read_file", "grep", "bash"])
    const observed = records.find((record) => record.event.type === "observation.recorded")
    assert.ok(observed)
    if (observed.event.type !== "observation.recorded") return
    assert.match(observed.event.output, /hello/)
    const messages = foldMessages(records.map((record) => record.event))
    const toolMessage = messages.find((message) => message.role === "tool")
    assert.equal(toolMessage?.toolCallId, "call_read")
    assert.match(toolMessage?.content ?? "", /hello/)
    assert.equal(provider.seen[1]?.find((message) => message.role === "tool")?.toolCallId, "call_read")
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(logDir, { recursive: true, force: true })
  }
})

test("runAgent stops at max steps and truncates tool output", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-loop-"))
  const logDir = await mkdtemp(path.join(os.tmpdir(), "repair-log-"))
  try {
    const body = `HEAD${"x".repeat(500)}TAIL`
    await writeFile(path.join(workspace, "long.txt"), body)
    const log = new JsonlLog(path.join(logDir, "events.jsonl"))
    const artifactDir = path.join(logDir, "artifacts")
    const provider = new ScriptedProvider([
      { text: "", toolCalls: [{ id: "call_long", name: "read_file", arguments: { path: "long.txt" } }] },
      { text: "", toolCalls: [{ id: "call_again", name: "read_file", arguments: { path: "long.txt" } }] }
    ])
    const result = await createAgentRuntime({ provider, workspace }).run({
      message: "读很长的文件",
      log,
      maxSteps: 1,
      outputLimit: 80,
      artifactDir,
      runId: "run-2"
    })

    assert.equal(result.reason, "max_steps")
    assert.equal(provider.calls, 1)
    const records = readJsonl(log.file)
    const visible = records.find((record) => record.event.type === "capabilities.visible")
    assert.ok(visible)
    if (visible.event.type !== "capabilities.visible") return
    assert.deepEqual(visible.event.names, ["read_file", "grep", "bash"])
    const truncated = records.find((record) => record.event.type === "context_truncated")
    assert.ok(truncated)
    if (truncated.event.type !== "context_truncated") return
    assert.ok(truncated.event.artifactPath)
    const saved = await readFile(truncated.event.artifactPath, "utf8")
    assert.match(saved, /HEAD/)
    assert.match(saved, /TAIL/)
    const observed = records.find((record) => record.event.type === "observation.recorded")
    assert.ok(observed)
    if (observed.event.type !== "observation.recorded") return
    assert.equal(observed.event.truncated, true)
    assert.ok(observed.event.output.length <= 80)
    assert.equal(observed.event.output.includes("x".repeat(200)), false)
    const executed = records.find((record) => record.event.type === "execution.finished")
    assert.ok(executed)
    if (executed.event.type !== "execution.finished") return
    assert.match(executed.event.output, /HEAD/)
    assert.match(executed.event.output, /TAIL/)
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(logDir, { recursive: true, force: true })
  }
})

test("an unknown tool becomes an observation instead of crashing the loop", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-loop-"))
  const logDir = await mkdtemp(path.join(os.tmpdir(), "repair-log-"))
  try {
    const log = new JsonlLog(path.join(logDir, "events.jsonl"))
    const provider = new ScriptedProvider([
      { text: "", toolCalls: [{ id: "call_missing", name: "missing", arguments: {} }] },
      { text: "没有这个工具", toolCalls: [] }
    ])
    const result = await createAgentRuntime({ provider, workspace, tools: [] }).run({
      message: "调用一个不存在的工具",
      log,
      maxSteps: 2,
      runId: "run-3"
    })
    assert.equal(result.reason, "max_steps")
    const records = readJsonl(log.file)
    const types = records.map((record) => record.event.type)
    assert.equal(types.includes("execution.started"), false)
    assert.equal(types.includes("intent.approved"), false)
    const rejected = records.find((record) => record.event.type === "intent.rejected")
    assert.ok(rejected)
    if (rejected.event.type !== "intent.rejected") return
    assert.equal(rejected.event.reason, "unknown_tool")
    const observed = records.find((record) => record.event.type === "observation.recorded")
    assert.ok(observed)
    if (observed.event.type !== "observation.recorded") return
    assert.equal(observed.event.ok, false)
    assert.match(observed.event.output, /Unknown tool: missing/)
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(logDir, { recursive: true, force: true })
  }
})

test("write_file stays hidden until a test command fails", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-loop-"))
  const logDir = await mkdtemp(path.join(os.tmpdir(), "repair-log-"))
  try {
    const log = new JsonlLog(path.join(logDir, "events.jsonl"))
    const executed: string[] = []
    const provider = new ScriptedProvider([
      { text: "", toolCalls: [{ id: "call_write", name: "write_file", arguments: { path: "a.txt", content: "x" } }] },
      { text: "", toolCalls: [{ id: "call_test", name: "bash", arguments: { command: "npm test" } }] },
      { text: "", toolCalls: [{ id: "call_fix", name: "write_file", arguments: { path: "a.txt", content: "fixed" } }] },
      { text: "", toolCalls: [{ id: "call_retest", name: "bash", arguments: { command: "npm test" } }] },
      { text: "改完了", toolCalls: [] }
    ])
    const result = await createAgentRuntime({
      provider,
      workspace,
      tools: [stubTool("read_file", "read", executed), stubTool("grep", "read", executed), stubTool("bash", "exec", executed, [false, true]), stubTool("write_file", "write", executed)]
    }).run({
      message: "修测试",
      log,
      runId: "run-visible"
    })

    assert.equal(result.reason, "completed")
    assert.deepEqual(executed, ["bash", "write_file", "bash"])
    assert.deepEqual(provider.seenTools[0], ["read_file", "grep", "bash"])
    assert.deepEqual(provider.seenTools[1], ["read_file", "grep", "bash"])
    assert.deepEqual(provider.seenTools[2], ["read_file", "grep", "bash", "write_file"])
    const records = readJsonl(log.file)
    const rejected = records.find((record) => record.event.type === "intent.rejected")
    assert.ok(rejected)
    if (rejected.event.type !== "intent.rejected") return
    assert.equal(rejected.event.name, "write_file")
    assert.equal(rejected.event.reason, "unknown_tool")
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(logDir, { recursive: true, force: true })
  }
})

test("a stop without a later passing test is sent back to the model", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-loop-"))
  const logDir = await mkdtemp(path.join(os.tmpdir(), "repair-log-"))
  try {
    const log = new JsonlLog(path.join(logDir, "events.jsonl"))
    const executed: string[] = []
    const provider = new ScriptedProvider([
      { text: "", toolCalls: [{ id: "call_fail", name: "bash", arguments: { command: "npm test" } }] },
      { text: "修好了", toolCalls: [] },
      { text: "", toolCalls: [{ id: "call_pass", name: "bash", arguments: { command: "npm test" } }] },
      { text: "现在通过了", toolCalls: [] }
    ])
    const result = await createAgentRuntime({
      provider,
      workspace,
      tools: [stubTool("read_file", "read", executed), stubTool("grep", "read", executed), stubTool("bash", "exec", executed, [false, true])]
    }).run({
      message: "修测试",
      log,
      runId: "run-verify"
    })

    assert.equal(result.reason, "completed")
    assert.equal(result.text, "现在通过了")
    assert.equal(provider.calls, 4)
    const sentBack = provider.seen[2]?.find((message) => message.role === "user" && message.content.includes("最后一次测试没有通过"))
    assert.ok(sentBack)
    const records = readJsonl(log.file)
    const checks = records.filter((record) => record.event.type === "verification.recorded")
    assert.equal(checks.length, 2)
    if (checks[0]?.event.type !== "verification.recorded" || checks[1]?.event.type !== "verification.recorded") return
    assert.equal(checks[0].event.ok, false)
    assert.equal(checks[1].event.ok, true)
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(logDir, { recursive: true, force: true })
  }
})

function stubTool(name: string, risk: Tool["risk"], executed: string[], ok: boolean | boolean[] = true): Tool {
  const results = Array.isArray(ok) ? ok : [ok]
  let index = 0
  return {
    name,
    description: name,
    risk,
    parameters: { type: "object", properties: {}, additionalProperties: false },
    validate(args) {
      return { ok: true, input: args }
    },
    async execute() {
      executed.push(name)
      const succeeded = results[Math.min(index, results.length - 1)] ?? true
      index += 1
      return { ok: succeeded, output: name, exitCode: succeeded ? 0 : 1 }
    }
  }
}
