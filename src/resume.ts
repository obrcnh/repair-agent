import { visibleToolNamesForStep } from "./capabilities.js"
import { emitObservation, settleIntent } from "./pipeline.js"
import type { ToolRegistry } from "./registry.js"
import type { AgentEvent } from "./types.js"

export const INTERRUPTED_OUTPUT =
  "中断：这个工具已经批准或已经开始执行，但日志里没有结果。runtime 没有重新执行它。无法判断它是否已经生效。需要的话请重新调用工具。"

interface OpenIntent {
  intent: Extract<AgentEvent, { type: "model.tool.intent" }>
  approved: boolean
  started: boolean
  finished?: Extract<AgentEvent, { type: "execution.finished" }>
  rejected?: Extract<AgentEvent, { type: "intent.rejected" }>
  observed: boolean
}

export async function closeOpenIntents(options: {
  events: AgentEvent[]
  registry: ToolRegistry
  outputLimit: number
  artifactDir?: string
  emit: (event: AgentEvent) => void
}): Promise<void> {
  const open = indexIntents(options.events)
  const visibleByStep = new Map<number, ReadonlySet<string>>()
  for (const item of open) {
    if (visibleByStep.has(item.intent.step)) continue
    visibleByStep.set(item.intent.step, new Set(visibleToolNamesForStep(options.events, item.intent.step, options.registry)))
  }
  for (const item of open) {
    if (item.observed) continue
    if (item.finished !== undefined) {
      emitObservation({
        intent: item.intent,
        ok: item.finished.ok,
        exitCode: item.finished.exitCode,
        output: item.finished.output,
        outputLimit: options.outputLimit,
        artifactDir: options.artifactDir,
        emit: options.emit
      })
      continue
    }
    if (item.rejected !== undefined) {
      emitObservation({
        intent: item.intent,
        ok: false,
        exitCode: null,
        output: item.rejected.output,
        outputLimit: options.outputLimit,
        artifactDir: options.artifactDir,
        emit: options.emit
      })
      continue
    }
    if (item.approved || item.started) {
      emitObservation({
        intent: item.intent,
        ok: false,
        exitCode: null,
        output: INTERRUPTED_OUTPUT,
        outputLimit: options.outputLimit,
        artifactDir: options.artifactDir,
        emit: options.emit
      })
      continue
    }
    await settleIntent({
      intent: item.intent,
      registry: options.registry,
      visible: visibleByStep.get(item.intent.step) ?? new Set(),
      outputLimit: options.outputLimit,
      artifactDir: options.artifactDir,
      emit: options.emit
    })
  }
}

function indexIntents(events: AgentEvent[]): OpenIntent[] {
  const byId = new Map<string, OpenIntent>()
  const order: OpenIntent[] = []
  for (const event of events) {
    if (event.type === "model.tool.intent") {
      const item: OpenIntent = { intent: event, approved: false, started: false, observed: false }
      byId.set(event.intentId, item)
      order.push(item)
      continue
    }
    if (event.type === "intent.approved" || event.type === "execution.started" || event.type === "execution.finished" || event.type === "intent.rejected" || event.type === "observation.recorded") {
      const item = byId.get(event.intentId)
      if (item === undefined) continue
      if (event.type === "intent.approved") item.approved = true
      if (event.type === "execution.started") item.started = true
      if (event.type === "execution.finished") item.finished = event
      if (event.type === "intent.rejected") item.rejected = event
      if (event.type === "observation.recorded") item.observed = true
    }
  }
  return order
}

export function highestStep(events: AgentEvent[]): number {
  let highest = 0
  for (const event of events) {
    if ("step" in event && typeof event.step === "number") {
      highest = Math.max(highest, event.step)
    }
  }
  return highest
}
