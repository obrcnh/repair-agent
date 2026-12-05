import assert from "node:assert/strict"
import test from "node:test"
import { truncateOutput } from "../src/context.js"

test("truncateOutput keeps the head and tail of a long tool result", () => {
  const text = `${"a".repeat(50)}MIDDLE${"z".repeat(50)}`
  const result = truncateOutput(text, 40)
  assert.equal(result.truncated, true)
  assert.equal(result.originalLength, text.length)
  assert.ok(result.text.length <= 40)
  assert.equal(result.text.startsWith("a"), true)
  assert.equal(result.text.endsWith("z"), true)
  assert.match(result.text, /truncated/)
})

test("truncateOutput leaves short text unchanged", () => {
  const result = truncateOutput("ok", 40)
  assert.deepEqual(result, { text: "ok", truncated: false, originalLength: 2 })
})
