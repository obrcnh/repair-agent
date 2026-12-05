import { readJsonl } from "./events.js"
import type { AgentEvent, EventRecord } from "./types.js"

export function formatReplay(file: string): string {
  return readJsonl(file).map(formatRecord).join("\n\n")
}

function formatRecord(record: EventRecord): string {
  const event = record.event
  const head = `${record.seq} ${event.type}`
  switch (event.type) {
    case "run_started":
      return `${head}\n  workspace: ${event.workspace}\n  provider: ${event.provider}\n  max_steps: ${event.maxSteps}\n  message: ${preview(event.message)}`
    case "capabilities.visible":
      return `${head} step=${event.step}\n  ${event.names.length === 0 ? "(none)" : event.names.join(", ")}`
    case "model_requested":
      return `${head} step=${event.step} messages=${event.messageCount}`
    case "model_completed": {
      const tools = event.toolCalls.map((call) => `${call.name} ${JSON.stringify(call.arguments)}`)
      const toolText = tools.length === 0 ? "(none)" : tools.join("\n  ")
      return `${head} step=${event.step}\n  text: ${preview(event.text)}\n  tools: ${toolText}`
    }
    case "model.text":
      return `${head} step=${event.step}\n  ${preview(event.text)}`
    case "model.tool.intent":
      return `${head} step=${event.step} ${event.intentId} ${event.name} ${JSON.stringify(event.input)}\n  provider_call: ${event.providerRef.rawId}`
    case "model.final":
      return `${head} step=${event.step} reason=${event.reason}\n  ${preview(event.text)}`
    case "intent.rejected":
      return `${head} step=${event.step} ${event.intentId} ${event.name} reason=${event.reason}\n  ${preview(event.output)}`
    case "intent.approved":
      return `${head} step=${event.step} ${event.intentId} ${event.name} risk=${event.risk}`
    case "execution.started":
      return `${head} step=${event.step} ${event.intentId} ${event.name}`
    case "execution.finished":
      return `${head} step=${event.step} ${event.intentId} ${event.name} ok=${event.ok} exit=${event.exitCode === null ? "null" : String(event.exitCode)}\n  ${preview(event.output)}`
    case "observation.recorded":
      return `${head} step=${event.step} ${event.intentId} ${event.name} ok=${event.ok} exit=${event.exitCode === null ? "null" : String(event.exitCode)} truncated=${event.truncated}\n  ${preview(event.output)}`
    case "tool_intent":
      return `${head} step=${event.step} ${event.name} ${JSON.stringify(event.arguments)}`
    case "tool_started":
      return `${head} step=${event.step} ${event.name}`
    case "tool_denied":
      return `${head} step=${event.step} ${event.name} reason=${event.reason}\n  ${preview(event.output)}`
    case "tool_finished":
      return `${head} step=${event.step} ${event.name} ok=${event.ok} truncated=${event.truncated} bytes=${event.originalLength}\n  ${preview(event.output)}`
    case "context_truncated":
      return `${head} step=${event.step} ${event.name} ${event.originalLength} -> ${event.keptLength}${event.artifactPath === undefined ? "" : `\n  artifact: ${event.artifactPath}`}`
    case "verification.recorded":
      return `${head} step=${event.step} ok=${event.ok}\n  ${preview(event.output)}`
    case "run_finished":
      return `${head} reason=${event.reason}\n  ${preview(event.text)}`
    case "error":
      return `${head}\n  ${preview(event.message)}`
    default:
      return assertNever(event)
  }
}

function preview(text: string): string {
  const oneLine = text.replaceAll("\n", "\\n")
  return oneLine.length > 300 ? `${oneLine.slice(0, 300)}...` : oneLine
}

function assertNever(event: never): string {
  return `unknown event ${(event as AgentEvent).type}`
}
