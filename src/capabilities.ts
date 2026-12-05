import type { ToolRegistry } from "./registry.js"
import type { AgentEvent, ToolDefinition } from "./types.js"

const BASE_TOOLS = ["read_file", "grep", "bash"]
const WRITE_TOOLS = ["edit_file", "write_file"]

export function visibleToolNames(events: AgentEvent[], registry: ToolRegistry): string[] {
  const names = BASE_TOOLS.filter((name) => registry.get(name) !== undefined)
  if (failedTestRan(events)) {
    for (const name of WRITE_TOOLS) {
      if (registry.get(name) !== undefined) names.push(name)
    }
  }
  return names
}

export function visibleToolNamesForStep(events: AgentEvent[], step: number, registry: ToolRegistry): string[] {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type === "capabilities.visible" && event.step === step) return [...event.names]
  }
  return visibleToolNames(
    events.filter((event) => {
      const stepOfEvent = eventStep(event)
      return stepOfEvent === undefined || stepOfEvent < step
    }),
    registry
  )
}

export function projectDefinitions(registry: ToolRegistry, names: readonly string[]): ToolDefinition[] {
  const byName = new Map(registry.definitions().map((definition) => [definition.name, definition]))
  return names.flatMap((name) => {
    const definition = byName.get(name)
    return definition === undefined ? [] : [definition]
  })
}

function failedTestRan(events: AgentEvent[]): boolean {
  const commands = new Map<string, string>()
  for (const event of events) {
    if (event.type !== "model.tool.intent" || event.name !== "bash") continue
    const command = bashCommand(event.input)
    if (command !== undefined) commands.set(event.intentId, command)
  }
  return events.some((event) => {
    if (event.type !== "execution.finished" || event.name !== "bash" || event.ok) return false
    const command = commands.get(event.intentId)
    return command !== undefined && isTestCommand(command)
  })
}

export function bashCommand(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null || !("command" in input)) return undefined
  const command = input.command
  return typeof command === "string" ? command : undefined
}

export function isTestCommand(command: string): boolean {
  return command.split(/&&|\|\||[;|&\n]/).some((segment) => {
    const trimmed = segment.trim()
    return /^(?:npm|pnpm|yarn)\s+(?:run\s+)?test(?:\s|$)/.test(trimmed) || /^node\s+(?:\S+\s+)*--test(?:\s|$)/.test(trimmed)
  })
}

function eventStep(event: AgentEvent): number | undefined {
  return "step" in event && typeof event.step === "number" ? event.step : undefined
}
