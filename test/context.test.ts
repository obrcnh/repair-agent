import assert from "node:assert/strict"
import test from "node:test"
import { projectToolOutput, truncateOutput } from "../src/context.js"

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

test("a long test result keeps the failure instead of the diagnostic dump", () => {
  const dump = Array.from({ length: 200 }, (_, index) => `row ${String(index).padStart(4, "0")} note=${"x".repeat(40)}`).join("\n")
  const failure = [
    "✖ quotes every catalog item twice (3.2ms)",
    "  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:",
    "",
    "  41800 !== 42000",
    "",
    "ℹ tests 1",
    "ℹ pass 0",
    "ℹ fail 1"
  ].join("\n")
  const output = `${dump}\n${failure}`
  const result = projectToolOutput({ name: "bash", input: { command: "npm test" }, output, limit: 800 })
  assert.equal(result.truncated, true)
  assert.equal(result.originalLength, output.length)
  assert.ok(result.text.length <= 800)
  assert.match(result.text, /失败摘要/)
  assert.match(result.text, /AssertionError/)
  assert.match(result.text, /ℹ fail 1/)
  assert.equal(result.text.includes("row 0100"), false)
})

test("a long non-test result still keeps the head and tail", () => {
  const output = `${"a".repeat(500)}MIDDLE${"z".repeat(500)}`
  const result = projectToolOutput({ name: "bash", input: { command: "find src -type f" }, output, limit: 80 })
  assert.equal(result.truncated, true)
  assert.match(result.text, /truncated/)
  assert.equal(result.text.startsWith("a"), true)
  assert.equal(result.text.endsWith("z"), true)
})
