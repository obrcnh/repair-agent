import assert from "node:assert/strict"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { JsonlLog, readJsonl } from "../src/events.js"
import { toModelEvents } from "../src/provider.js"
import { createAgentRuntime } from "../src/runtime.js"
import { INTERRUPTED_OUTPUT } from "../src/resume.js"
import type { AgentEvent, ModelEvent, ModelMessage, ModelProvider, ModelTurn, Tool } from "../src/types.js"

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
    return toModelEvents(turn ?? { text: "继续完成", toolCalls: [] }, {
      runId: input.runId,
      step: input.step,
      provider: this.id
    })
  }
}

test("resume does not re-run a tool that already has an observation", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-resume-"))
  const logDir = await mkdtemp(path.join(os.tmpdir(), "repair-resume-log-"))
  try {
    const logFile = path.join(logDir, "events.jsonl")
    const log = new JsonlLog(logFile)
    writeHistory(log, workspace, [
      intent("intent_1_1", "call_1"),
      { type: "model.final", runId: "run-r", step: 1, reason: "tool_intent", text: "" },
      { type: "intent.approved", runId: "run-r", step: 1, intentId: "intent_1_1", name: "bash", risk: "exec" },
      { type: "execution.started", runId: "run-r", step: 1, intentId: "intent_1_1", name: "bash" },
      {
        type: "execution.finished",
        runId: "run-r",
        step: 1,
        intentId: "intent_1_1",
        name: "bash",
        ok: false,
        exitCode: 1,
        output: "tests failed"
      },
      {
        type: "observation.recorded",
        runId: "run-r",
        step: 1,
        intentId: "intent_1_1",
        name: "bash",
        ok: false,
        exitCode: 1,
        output: "tests failed",
        truncated: false,
        originalLength: "tests failed".length
      }
    ])
    const counter = trackExecutions()
    const provider = new ScriptedProvider([{ text: "已经知道失败了", toolCalls: [] }])
    const result = await createAgentRuntime({ provider, workspace, tools: [counter.tool] }).resume({ logFile, maxSteps: 2 })

    assert.equal(counter.executions, 0)
    assert.equal(provider.calls, 1)
    assert.equal(result.runId, "run-r")
    assert.equal(result.reason, "max_steps")
    assert.match(provider.seen[0]?.find((message) => message.role === "tool")?.content ?? "", /tests failed/)
    const records = readJsonl(logFile)
    assert.equal(records.at(-1)?.seq, records.length)
    assert.equal(records.at(-1)?.event.type, "run_finished")
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(logDir, { recursive: true, force: true })
  }
})

test("resume records an interruption when execution started without a result", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-resume-"))
  const logDir = await mkdtemp(path.join(os.tmpdir(), "repair-resume-log-"))
  try {
    const logFile = path.join(logDir, "events.jsonl")
    const log = new JsonlLog(logFile)
    writeHistory(log, workspace, [
      intent("intent_1_1", "call_1"),
      { type: "model.final", runId: "run-r", step: 1, reason: "tool_intent", text: "" },
      { type: "intent.approved", runId: "run-r", step: 1, intentId: "intent_1_1", name: "bash", risk: "exec" },
      { type: "execution.started", runId: "run-r", step: 1, intentId: "intent_1_1", name: "bash" }
    ])
    const counter = trackExecutions()
    const provider = new ScriptedProvider([{ text: "需要决定是否重试", toolCalls: [] }])
    await createAgentRuntime({ provider, workspace, tools: [counter.tool] }).resume({ logFile, maxSteps: 2 })

    assert.equal(counter.executions, 0)
    assert.match(provider.seen[0]?.find((message) => message.role === "tool")?.content ?? "", /中断/)
    const records = readJsonl(logFile)
    const observed = records.find((record) => record.event.type === "observation.recorded")
    assert.ok(observed)
    if (observed.event.type !== "observation.recorded") return
    assert.equal(observed.event.output, INTERRUPTED_OUTPUT)
    assert.equal(observed.event.ok, false)
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(logDir, { recursive: true, force: true })
  }
})

test("resume executes a proposed tool that was never approved", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-resume-"))
  const logDir = await mkdtemp(path.join(os.tmpdir(), "repair-resume-log-"))
  try {
    const logFile = path.join(logDir, "events.jsonl")
    const log = new JsonlLog(logFile)
    writeHistory(log, workspace, [
      intent("intent_1_1", "call_1"),
      { type: "model.final", runId: "run-r", step: 1, reason: "tool_intent", text: "" }
    ])
    const counter = trackExecutions()
    const provider = new ScriptedProvider([{ text: "执行过了", toolCalls: [] }])
    await createAgentRuntime({ provider, workspace, tools: [counter.tool] }).resume({ logFile })

    assert.equal(counter.executions, 1)
    assert.match(provider.seen[0]?.find((message) => message.role === "tool")?.content ?? "", /ran/)
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(logDir, { recursive: true, force: true })
  }
})

test("resume shows write_file after a failed test and can finish a proposed write", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-resume-"))
  const logDir = await mkdtemp(path.join(os.tmpdir(), "repair-resume-log-"))
  try {
    const logFile = path.join(logDir, "events.jsonl")
    const log = new JsonlLog(logFile)
    const bash = countingTool("bash", "exec")
    const write = countingTool("write_file", "write")
    writeHistory(log, workspace, [
      intent("intent_1_1", "call_1"),
      { type: "model.final", runId: "run-r", step: 1, reason: "tool_intent", text: "" },
      { type: "intent.approved", runId: "run-r", step: 1, intentId: "intent_1_1", name: "bash", risk: "exec" },
      { type: "execution.started", runId: "run-r", step: 1, intentId: "intent_1_1", name: "bash" },
      {
        type: "execution.finished",
        runId: "run-r",
        step: 1,
        intentId: "intent_1_1",
        name: "bash",
        ok: false,
        exitCode: 1,
        output: "tests failed"
      },
      {
        type: "observation.recorded",
        runId: "run-r",
        step: 1,
        intentId: "intent_1_1",
        name: "bash",
        ok: false,
        exitCode: 1,
        output: "tests failed",
        truncated: false,
        originalLength: "tests failed".length
      },
      {
        type: "model.tool.intent",
        runId: "run-r",
        step: 2,
        intentId: "intent_2_1",
        name: "write_file",
        input: { path: "a.txt", content: "fixed" },
        providerRef: { provider: "scripted", rawId: "call_write" }
      },
      { type: "model.final", runId: "run-r", step: 2, reason: "tool_intent", text: "" }
    ])
    const provider = new ScriptedProvider([{ text: "写过了", toolCalls: [] }])
    await createAgentRuntime({
      provider,
      workspace,
      tools: [tool("read_file", "read"), tool("grep", "read"), bash.tool, write.tool]
    }).resume({ logFile, maxSteps: 3 })

    assert.equal(bash.executions, 0)
    assert.equal(write.executions, 1)
    assert.deepEqual(provider.seenTools[0], ["read_file", "grep", "bash", "write_file"])
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(logDir, { recursive: true, force: true })
  }
})

test("resume rejects a proposed write_file when no test has failed", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-resume-"))
  const logDir = await mkdtemp(path.join(os.tmpdir(), "repair-resume-log-"))
  try {
    const logFile = path.join(logDir, "events.jsonl")
    const log = new JsonlLog(logFile)
    const write = countingTool("write_file", "write")
    writeHistory(log, workspace, [
      {
        type: "model.tool.intent",
        runId: "run-r",
        step: 1,
        intentId: "intent_1_1",
        name: "write_file",
        input: { path: "a.txt", content: "early" },
        providerRef: { provider: "scripted", rawId: "call_write" }
      },
      { type: "model.final", runId: "run-r", step: 1, reason: "tool_intent", text: "" }
    ])
    const provider = new ScriptedProvider([{ text: "还不能改", toolCalls: [] }])
    await createAgentRuntime({
      provider,
      workspace,
      tools: [tool("read_file", "read"), tool("grep", "read"), tool("bash", "exec"), write.tool]
    }).resume({ logFile, maxSteps: 2 })

    assert.equal(write.executions, 0)
    assert.deepEqual(provider.seenTools[0], ["read_file", "grep", "bash"])
    const records = readJsonl(logFile)
    const rejected = records.find((record) => record.event.type === "intent.rejected")
    assert.ok(rejected)
    if (rejected.event.type !== "intent.rejected") return
    assert.equal(rejected.event.reason, "unknown_tool")
    assert.equal(records.some((record) => record.event.type === "execution.started"), false)
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(logDir, { recursive: true, force: true })
  }
})

test("resume of a finished log does not call the model", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "repair-resume-"))
  const logDir = await mkdtemp(path.join(os.tmpdir(), "repair-resume-log-"))
  try {
    const logFile = path.join(logDir, "events.jsonl")
    const log = new JsonlLog(logFile)
    writeHistory(log, workspace, [
      { type: "model.text", runId: "run-r", step: 1, text: "修好了" },
      { type: "model.final", runId: "run-r", step: 1, reason: "stop", text: "修好了" },
      { type: "run_finished", runId: "run-r", reason: "completed", text: "修好了" }
    ])
    const before = await readFile(logFile, "utf8")
    const provider = new ScriptedProvider([{ text: "不应出现", toolCalls: [] }])
    const result = await createAgentRuntime({ provider, workspace, tools: [] }).resume({ logFile })
    assert.equal(provider.calls, 0)
    assert.equal(result.text, "修好了")
    assert.equal(await readFile(logFile, "utf8"), before)
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(logDir, { recursive: true, force: true })
  }
})

function tool(name: string, risk: Tool["risk"]): Tool {
  return {
    name,
    description: name,
    risk,
    parameters: { type: "object", properties: {}, additionalProperties: false },
    validate(args) {
      return { ok: true, input: args }
    },
    async execute() {
      return { ok: true, output: name, exitCode: 0 }
    }
  }
}

function countingTool(name: string, risk: Tool["risk"]): { tool: Tool; executions: number } {
  const state = { executions: 0 }
  return {
    get executions() {
      return state.executions
    },
    tool: {
      name,
      description: name,
      risk,
      parameters: { type: "object", properties: {}, additionalProperties: false },
      validate(args) {
        return { ok: true, input: args }
      },
      async execute() {
        state.executions += 1
        return { ok: true, output: "ran", exitCode: 0 }
      }
    }
  }
}

function trackExecutions(): { tool: Tool; executions: number } {
  const state = { executions: 0 }
  return {
    get executions() {
      return state.executions
    },
    tool: {
      name: "bash",
      description: "test bash",
      risk: "exec",
      parameters: { type: "object", properties: { command: { type: "string" } }, additionalProperties: false },
      validate() {
        return { ok: true, input: { command: "npm test" } }
      },
      async execute() {
        state.executions += 1
        return { ok: true, output: "ran", exitCode: 0 }
      }
    }
  }
}

function writeHistory(log: JsonlLog, workspace: string, events: AgentEvent[]): void {
  log.write({
    type: "run_started",
    runId: "run-r",
    workspace,
    message: "修测试",
    maxSteps: 15,
    provider: "scripted"
  })
  for (const event of events) log.write(event)
}

function intent(intentId: string, rawId: string): AgentEvent {
  return {
    type: "model.tool.intent",
    runId: "run-r",
    step: 1,
    intentId,
    name: "bash",
    input: { command: "npm test" },
    providerRef: { provider: "scripted", rawId }
  }
}
