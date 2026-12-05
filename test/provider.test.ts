import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import path from "node:path"
import test from "node:test"
import { projectToolOutput } from "../src/context.js"
import { createOpenAICompatibleProvider } from "../src/provider.js"

test("the ledger example fails with a long diagnostic", () => {
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  delete env.NODE_CHANNEL_FD
  const result = spawnSync("node", ["--test", "src/ledger.test.js"], {
    cwd: path.join(process.cwd(), "examples", "buggy-ledger"),
    encoding: "utf8",
    env
  })
  const output = `${result.stdout}\n${result.stderr}`
  assert.notEqual(result.status, 0)
  assert.ok(output.length > 8_000)
  const projected = projectToolOutput({ name: "bash", input: { command: "npm test" }, output })
  assert.equal(projected.truncated, true)
  assert.ok(projected.text.length <= 8_000)
  assert.match(projected.text, /AssertionError/)
  assert.equal(projected.text.includes("row 0100"), false)
})

test("the example adder fails its test", () => {
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  delete env.NODE_CHANNEL_FD
  const result = spawnSync("node", ["--test", "src/add.test.js"], {
    cwd: path.join(process.cwd(), "examples", "buggy-adder"),
    encoding: "utf8",
    env
  })
  assert.notEqual(result.status, 0)
  assert.match(`${result.stdout}\n${result.stderr}`, /adds two numbers/)
})

test("provider parses tool calls and sends tool results back", async () => {
  let seen: { url: string; body: { messages: Array<{ role: string; tool_call_id?: string }> } } | undefined
  const provider = createOpenAICompatibleProvider({
    apiKey: "test-key",
    baseURL: "http://example.test/v1",
    model: "demo-model",
    fetchImpl: (async (url, init) => {
      seen = {
        url: String(url),
        body: JSON.parse(String(init?.body)) as { messages: Array<{ role: string; tool_call_id?: string }> }
      }
      assert.equal(init?.headers && (init.headers as Record<string, string>).authorization, "Bearer test-key")
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: "done",
                tool_calls: [
                  { id: "call_1", function: { name: "read_file", arguments: "{\"path\":\"src/add.js\"}" } }
                ]
              }
            }
          ]
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    }) as typeof fetch
  })

  const turn = await provider.complete({
    messages: [
      { role: "user", content: "修测试" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "call_1", name: "read_file", arguments: { path: "src/add.js" } }]
      },
      { role: "tool", content: "file body", toolCallId: "call_1" }
    ],
    tools: [
      {
        name: "read_file",
        description: "read",
        parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] }
      }
    ],
    runId: "run-provider",
    step: 1
  })

  assert.equal(seen?.url, "http://example.test/v1/chat/completions")
  assert.equal(seen?.body.messages[2]?.role, "tool")
  assert.equal(seen?.body.messages[2]?.tool_call_id, "call_1")
  const intent = turn.find((event) => event.type === "model.tool.intent")
  const finalEvent = turn.find((event) => event.type === "model.final")
  assert.ok(intent)
  assert.ok(finalEvent)
  if (intent?.type !== "model.tool.intent" || finalEvent?.type !== "model.final") return
  assert.equal(intent.name, "read_file")
  assert.equal(intent.providerRef.rawId, "call_1")
  assert.deepEqual(intent.input, { path: "src/add.js" })
  assert.equal(finalEvent.reason, "tool_intent")
  assert.equal(finalEvent.text, "done")
})
