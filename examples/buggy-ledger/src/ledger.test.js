import assert from "node:assert/strict"
import test from "node:test"
import { catalog, quote } from "./ledger.js"

test("quotes every catalog item twice", () => {
  const lines = catalog.map(([sku]) => ({ sku, qty: 2 }))
  const expected = catalog.reduce((sum, [, price]) => sum + price * 2, 0)
  const actual = quote(lines)
  const dump = lines.map((line, index) => {
    const price = catalog[index][1]
    return `row ${String(index).padStart(4, "0")} sku=${line.sku} qty=${line.qty} unit=${price} extended=${price * line.qty} note=${"x".repeat(40)}`
  }).join("\n")
  console.log(dump)
  assert.equal(actual, expected)
})
