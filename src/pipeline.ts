import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { projectToolOutput } from "./context.js"
import type { ToolRegistry } from "./registry.js"
import type { AgentEvent, ToolResult } from "./types.js"

export async function settleIntent(options: {
  intent: Extract<AgentEvent, { type: "model.tool.intent" }>
  registry: ToolRegistry
  visible: ReadonlySet<string>
  outputLimit: number
  artifactDir?: string
  emit: (event: AgentEvent) => void
}): Promise<void> {
  const { intent, registry, visible, outputLimit, artifactDir, emit } = options
  if (!visible.has(intent.name)) {
    reject(intent, "unknown_tool", `Unknown tool: ${intent.name}`, emit)
    return
  }
  const tool = registry.get(intent.name)
  if (tool === undefined || intent.name === "") {
    reject(intent, "unknown_tool", `Unknown tool: ${intent.name}`, emit)
    return
  }

  const validation = tool.validate(intent.input)
  if (!validation.ok) {
    reject(intent, validation.reason, validation.output, emit)
    return
  }

  emit({
    type: "intent.approved",
    runId: intent.runId,
    step: intent.step,
    intentId: intent.intentId,
    name: intent.name,
    risk: tool.risk
  })
  emit({
    type: "execution.started",
    runId: intent.runId,
    step: intent.step,
    intentId: intent.intentId,
    name: intent.name
  })

  let result: ToolResult
  try {
    result = await tool.execute(validation.input)
  } catch (error) {
    result = {
      ok: false,
      output: error instanceof Error ? error.message : String(error),
      exitCode: null,
      reason: "tool_error"
    }
  }

  emit({
    type: "execution.finished",
    runId: intent.runId,
    step: intent.step,
    intentId: intent.intentId,
    name: intent.name,
    ok: result.ok,
    exitCode: result.exitCode ?? null,
    output: result.output,
    ...(result.reason === undefined ? {} : { reason: result.reason })
  })
  emitObservation({
    intent,
    ok: result.ok,
    exitCode: result.exitCode ?? null,
    output: result.output,
    outputLimit,
    artifactDir,
    emit
  })
}

function reject(
  intent: Extract<AgentEvent, { type: "model.tool.intent" }>,
  reason: string,
  output: string,
  emit: (event: AgentEvent) => void
): void {
  emit({
    type: "intent.rejected",
    runId: intent.runId,
    step: intent.step,
    intentId: intent.intentId,
    name: intent.name,
    reason,
    output
  })
  emit({
    type: "observation.recorded",
    runId: intent.runId,
    step: intent.step,
    intentId: intent.intentId,
    name: intent.name,
    ok: false,
    output,
    truncated: false,
    originalLength: output.length,
    exitCode: null
  })
}

export function emitObservation(options: {
  intent: Extract<AgentEvent, { type: "model.tool.intent" }>
  ok: boolean
  exitCode: number | null
  output: string
  outputLimit: number
  artifactDir?: string
  emit: (event: AgentEvent) => void
}): void {
  const truncated = projectToolOutput({
    name: options.intent.name,
    input: options.intent.input,
    output: options.output,
    limit: options.outputLimit
  })
  let artifactPath: string | undefined
  if (truncated.truncated && options.artifactDir !== undefined) {
    mkdirSync(options.artifactDir, { recursive: true })
    artifactPath = path.join(options.artifactDir, `${safeFileName(options.intent.intentId)}.txt`)
    writeFileSync(artifactPath, options.output, "utf8")
  }
  if (truncated.truncated) {
    options.emit({
      type: "context_truncated",
      runId: options.intent.runId,
      step: options.intent.step,
      toolCallId: options.intent.intentId,
      name: options.intent.name,
      originalLength: truncated.originalLength,
      keptLength: truncated.text.length,
      ...(artifactPath === undefined ? {} : { artifactPath })
    })
  }
  options.emit({
    type: "observation.recorded",
    runId: options.intent.runId,
    step: options.intent.step,
    intentId: options.intent.intentId,
    name: options.intent.name,
    ok: options.ok,
    output: truncated.text,
    truncated: truncated.truncated,
    originalLength: truncated.originalLength,
    exitCode: options.exitCode,
    ...(artifactPath === undefined ? {} : { artifactPath })
  })
}

function safeFileName(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]/g, "_")
  return cleaned === "" ? "tool" : cleaned
}
