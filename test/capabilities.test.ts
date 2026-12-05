import assert from "node:assert/strict"
import test from "node:test"
import { visibleToolNames, visibleToolNamesForStep } from "../src/capabilities.js"
import { createRegistry } from "../src/registry.js"
import type { AgentEvent, Tool } from "../src/types.js"

const registry = createRegistry(["read_file", "grep", "bash", "write_file"].map((name) => tool(name)))

test("edit_file appears with write_file after a failed test", () => {
  const both = createRegistry(["read_file", "grep", "bash", "edit_file", "write_file"].map((name) => tool(name)))
  assert.deepEqual(visibleToolNames([], both), ["read_file", "grep", "bash"])
  assert.deepEqual(visibleToolNames(bashRun("npm test", false), both), ["read_file", "grep", "bash", "edit_file", "write_file"])
})

test("write_file is hidden until a test command has failed", () => {
  assert.deepEqual(visibleToolNames([], registry), ["read_file", "grep", "bash"])
  assert.deepEqual(visibleToolNames(bashRun("ls missing", false), registry), ["read_file", "grep", "bash"])
  assert.deepEqual(visibleToolNames(bashRun("npm test", true), registry), ["read_file", "grep", "bash"])
  assert.deepEqual(visibleToolNames(bashRun("npm testing", false), registry), ["read_file", "grep", "bash"])
  assert.deepEqual(visibleToolNames(bashRun("echo npm test", false), registry), ["read_file", "grep", "bash"])
  assert.deepEqual(visibleToolNames(bashRun("npm test", false), registry), ["read_file", "grep", "bash", "write_file"])
  assert.deepEqual(visibleToolNames(bashRun("npm run test", false), registry), ["read_file", "grep", "bash", "write_file"])
  assert.deepEqual(visibleToolNames(bashRun("cd src && npm test", false), registry), ["read_file", "grep", "bash", "write_file"])
  assert.deepEqual(visibleToolNames(bashRun("npm test | tail -5", false), registry), ["read_file", "grep", "bash", "write_file"])
  assert.deepEqual(visibleToolNames(bashRun("pnpm test", false), registry), ["read_file", "grep", "bash", "write_file"])
  assert.deepEqual(visibleToolNames(bashRun("yarn test", false), registry), ["read_file", "grep", "bash", "write_file"])
  assert.deepEqual(visibleToolNames(bashRun("node --test src/add.test.js", false), registry), ["read_file", "grep", "bash", "write_file"])
})

test("an interrupted test does not reveal write_file", () => {
  const events: AgentEvent[] = [
    {
      type: "model.tool.intent",
      runId: "r",
      step: 1,
      intentId: "i",
      name: "bash",
      input: { command: "npm test" },
      providerRef: { provider: "scripted", rawId: "c" }
    },
    {
      type: "observation.recorded",
      runId: "r",
      step: 1,
      intentId: "i",
      name: "bash",
      ok: false,
      output: "中断：这个工具已经批准或已经开始执行，但日志里没有结果。",
      truncated: false,
      originalLength: 10,
      exitCode: null
    }
  ]
  assert.deepEqual(visibleToolNames(events, registry), ["read_file", "grep", "bash"])
})

test("a proposed write uses the visible set from before that step", () => {
  const failed = bashRun("npm test", false)
  const sameStep = visibleToolNamesForStep(failed, 1, registry)
  assert.deepEqual(sameStep, ["read_file", "grep", "bash"])
  const nextStep = visibleToolNamesForStep(failed, 2, registry)
  assert.deepEqual(nextStep, ["read_file", "grep", "bash", "write_file"])

  const recorded: AgentEvent[] = [
    ...failed,
    { type: "capabilities.visible", runId: "r", step: 2, names: ["bash"] }
  ]
  assert.deepEqual(visibleToolNamesForStep(recorded, 2, registry), ["bash"])
})

function tool(name: string): Tool {
  const risk = name === "write_file" || name === "edit_file" ? "write" : name === "bash" ? "exec" : "read"
  return {
    name,
    description: name,
    risk,
    parameters: {},
    validate() {
      return { ok: true, input: {} }
    },
    async execute() {
      return { ok: true, output: "" }
    }
  }
}

function bashRun(command: string, ok: boolean): AgentEvent[] {
  return [
    {
      type: "model.tool.intent",
      runId: "r",
      step: 1,
      intentId: "i",
      name: "bash",
      input: { command },
      providerRef: { provider: "scripted", rawId: "c" }
    },
    {
      type: "execution.finished",
      runId: "r",
      step: 1,
      intentId: "i",
      name: "bash",
      ok,
      exitCode: ok ? 0 : 1,
      output: ok ? "pass" : "fail"
    }
  ]
}
