import { systemPrompt } from "./prompt.js"
import type { AgentEvent, ModelMessage } from "./types.js"

interface TurnDraft {
  text: string
  intents: Array<{ intentId: string; name: string; input: unknown; rawId: string }>
  observations: Map<string, { output: string; rawId: string }>
  notes: string[]
}

export function foldMessages(events: AgentEvent[]): ModelMessage[] {
  const started = events.find((event) => event.type === "run_started")
  if (started === undefined || started.type !== "run_started") return []

  const messages: ModelMessage[] = [
    { role: "system", content: systemPrompt(started.workspace) },
    { role: "user", content: started.message }
  ]
  const steps = new Map<number, TurnDraft>()

  const ensure = (step: number): TurnDraft => {
    const existing = steps.get(step)
    if (existing !== undefined) return existing
    const created: TurnDraft = { text: "", intents: [], observations: new Map(), notes: [] }
    steps.set(step, created)
    return created
  }

  for (const event of events) {
    if (event.type === "model.text") {
      ensure(event.step).text = event.text
    } else if (event.type === "model.tool.intent") {
      ensure(event.step).intents.push({
        intentId: event.intentId,
        name: event.name,
        input: event.input,
        rawId: event.providerRef.rawId
      })
    } else if (event.type === "verification.recorded" && !event.ok) {
      ensure(event.step).notes.push(event.output)
    } else if (event.type === "observation.recorded") {
      const turn = ensure(event.step)
      const intent = turn.intents.find((item) => item.intentId === event.intentId)
      turn.observations.set(event.intentId, {
        output: event.output,
        rawId: intent?.rawId ?? event.intentId
      })
    }
  }

  for (const step of [...steps.keys()].sort((left, right) => left - right)) {
    const turn = steps.get(step)
    if (turn === undefined) continue
    if (turn.intents.length === 0) {
      if (turn.text !== "") messages.push({ role: "assistant", content: turn.text })
      for (const note of turn.notes) messages.push({ role: "user", content: note })
      continue
    }
    messages.push({
      role: "assistant",
      content: turn.text,
      toolCalls: turn.intents.map((intent) => ({
        id: intent.rawId,
        name: intent.name,
        arguments: intent.input
      }))
    })
    for (const intent of turn.intents) {
      const observation = turn.observations.get(intent.intentId)
      messages.push({
        role: "tool",
        content: observation?.output ?? "",
        toolCallId: observation?.rawId ?? intent.rawId
      })
    }
  }

  return messages
}
