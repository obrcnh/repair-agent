import { projectDefinitions, visibleToolNames } from "./capabilities.js"
import { DEFAULT_TOOL_OUTPUT_LIMIT } from "./context.js"
import type { JsonlLog } from "./events.js"
import { settleIntent } from "./pipeline.js"
import type { ToolRegistry } from "./registry.js"
import { closeOpenIntents, highestStep } from "./resume.js"
import { foldMessages } from "./state.js"
import type { AgentEvent, ModelEvent, ModelProvider, RunReason } from "./types.js"
import { verifyRepair } from "./verify.js"
import { realWorkspace } from "./workspace.js"

export interface RunInput {
  provider: ModelProvider
  workspace: string
  message: string
  log: JsonlLog
  registry: ToolRegistry
  maxSteps?: number
  outputLimit?: number
  artifactDir?: string
  runId?: string
  onEvent?: (event: AgentEvent) => void
}

export interface RunResult {
  runId: string
  text: string
  reason: RunReason
  logFile: string
}

export async function runAgent(input: RunInput): Promise<RunResult> {
  const workspace = realWorkspace(input.workspace)
  const runId = input.runId ?? crypto.randomUUID()
  const maxSteps = input.maxSteps ?? 15
  const events: AgentEvent[] = []
  const emit = createEmitter(events, input)
  emit({
    type: "run_started",
    runId,
    workspace,
    message: input.message,
    maxSteps,
    provider: input.provider.id
  })
  return drive({ input, events, emit, runId, maxSteps, startStep: 1 })
}

export async function resumeAgent(input: RunInput & { priorEvents: AgentEvent[] }): Promise<RunResult> {
  const started = input.priorEvents.find((event) => event.type === "run_started")
  if (started === undefined || started.type !== "run_started") {
    throw new Error("log has no run_started event")
  }
  const finished = [...input.priorEvents].reverse().find((event) => event.type === "run_finished")
  if (finished !== undefined && finished.type === "run_finished") {
    return { runId: started.runId, text: finished.text, reason: finished.reason, logFile: input.log.file }
  }

  const events = [...input.priorEvents]
  const emit = createEmitter(events, input)
  const outputLimit = input.outputLimit ?? DEFAULT_TOOL_OUTPUT_LIMIT
  await closeOpenIntents({
    events,
    registry: input.registry,
    outputLimit,
    artifactDir: input.artifactDir,
    emit
  })
  return drive({
    input,
    events,
    emit,
    runId: started.runId,
    maxSteps: input.maxSteps ?? started.maxSteps,
    startStep: highestStep(events) + 1
  })
}

async function drive(options: {
  input: RunInput
  events: AgentEvent[]
  emit: (event: AgentEvent) => void
  runId: string
  maxSteps: number
  startStep: number
}): Promise<RunResult> {
  const { input, events, emit, runId, maxSteps, startStep } = options
  const outputLimit = input.outputLimit ?? DEFAULT_TOOL_OUTPUT_LIMIT
  const registry = input.registry

  try {
    for (let step = startStep; step <= maxSteps; step += 1) {
      const messages = foldMessages(events)
      const names = visibleToolNames(events, registry)
      const visible = new Set(names)
      emit({ type: "capabilities.visible", runId, step, names })
      emit({ type: "model_requested", runId, step, messageCount: messages.length })
      const modelEvents = await input.provider.complete({
        messages,
        tools: projectDefinitions(registry, names),
        runId,
        step
      })
      for (const event of modelEvents) emit(event)

      const intents = modelEvents.filter((event) => event.type === "model.tool.intent")
      if (intents.length === 0) {
        const text = finalText(modelEvents)
        const verification = verifyRepair(events)
        emit({ type: "verification.recorded", runId, step, ok: verification.ok, output: verification.output })
        if (verification.ok) {
          emit({ type: "run_finished", runId, reason: "completed", text })
          return { runId, text, reason: "completed", logFile: input.log.file }
        }
        continue
      }

      for (const intent of intents) {
        await settleIntent({ intent, registry, visible, outputLimit, artifactDir: input.artifactDir, emit })
      }
    }

    const text = `Stopped after ${maxSteps} model calls.`
    emit({ type: "run_finished", runId, reason: "max_steps", text })
    return { runId, text, reason: "max_steps", logFile: input.log.file }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    emit({ type: "error", runId, message })
    emit({ type: "run_finished", runId, reason: "error", text: message })
    return { runId, text: message, reason: "error", logFile: input.log.file }
  }
}

function createEmitter(events: AgentEvent[], input: RunInput): (event: AgentEvent) => void {
  return (event) => {
    events.push(event)
    input.log.write(event)
    input.onEvent?.(event)
  }
}

function finalText(events: ModelEvent[]): string {
  const finalEvent = [...events].reverse().find((event) => event.type === "model.final")
  return finalEvent !== undefined && finalEvent.type === "model.final" ? finalEvent.text : ""
}
