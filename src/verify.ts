import { bashCommand, isTestCommand } from "./capabilities.js"
import type { AgentEvent } from "./types.js"

const NO_TEST = "核对没有通过：日志里还没有一次跑完的测试。请用 bash 跑测试，通过之后才能结束。"
const TEST_FAILED = "核对没有通过：最后一次测试没有通过。请继续修改并重新跑测试，通过之前不要结束。"
const WRITE_AFTER = "核对没有通过：最后一次测试通过之后又写过文件。请重新跑测试。"
const PASSED = "核对通过：最后一次测试已经通过，而且之后没有再写文件。"

export function verifyRepair(events: AgentEvent[]): { ok: boolean; output: string } {
  const commands = new Map<string, string>()
  let lastTest: { index: number; ok: boolean } | undefined
  let lastWrite: number | undefined
  events.forEach((event, index) => {
    if (event.type === "model.tool.intent" && event.name === "bash") {
      const command = bashCommand(event.input)
      if (command !== undefined) commands.set(event.intentId, command)
    }
    if (event.type === "execution.finished" && event.name === "bash") {
      const command = commands.get(event.intentId)
      if (command !== undefined && isTestCommand(command)) lastTest = { index, ok: event.ok }
    }
    if (event.type === "execution.finished" && (event.name === "write_file" || event.name === "edit_file") && event.ok) {
      lastWrite = index
    }
  })

  if (lastTest === undefined) return { ok: false, output: NO_TEST }
  if (!lastTest.ok) return { ok: false, output: TEST_FAILED }
  if (lastWrite !== undefined && lastWrite > lastTest.index) return { ok: false, output: WRITE_AFTER }
  return { ok: true, output: PASSED }
}
