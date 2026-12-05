import type { ModelEvent, ModelMessage, ModelProvider, ModelTurn, ToolCall, ToolDefinition } from "./types.js"

interface OpenAIToolCall {
  id?: string
  function?: {
    name?: string
    arguments?: unknown
  }
}

interface OpenAIResponse {
  choices?: Array<{
    message?: {
      content?: string | null
      tool_calls?: OpenAIToolCall[]
    }
  }>
}

export function createOpenAICompatibleProvider(options: {
  apiKey: string
  baseURL: string
  model: string
  fetchImpl?: typeof fetch
}): ModelProvider {
  const fetchImpl = options.fetchImpl ?? fetch
  return {
    id: `openai-compatible:${options.model}`,
    async complete(input): Promise<ModelEvent[]> {
      const response = await fetchImpl(`${options.baseURL}/chat/completions`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          "content-type": "application/json"
        },
        body: JSON.stringify({
          model: options.model,
          messages: input.messages.map(toOpenAIMessage),
          tools: input.tools.map(toOpenAITool),
          tool_choice: "auto"
        }),
        signal: AbortSignal.timeout(120_000)
      })

      if (!response.ok) {
        const body = await response.text()
        throw new Error(`Model request failed (${response.status}): ${body.slice(0, 500)}`)
      }

      const payload = (await response.json()) as OpenAIResponse
      const message = payload.choices?.[0]?.message
      if (message === undefined) {
        throw new Error("Model response did not include a message.")
      }

      return toModelEvents(
        {
          text: message.content ?? "",
          toolCalls: (message.tool_calls ?? []).map(parseToolCall)
        },
        { runId: input.runId, step: input.step, provider: `openai-compatible:${options.model}` }
      )
    }
  }
}

function toOpenAIMessage(message: ModelMessage): Record<string, unknown> {
  if (message.role === "tool") {
    return {
      role: "tool",
      tool_call_id: message.toolCallId,
      content: message.content
    }
  }
  if (message.role === "assistant" && message.toolCalls !== undefined && message.toolCalls.length > 0) {
    return {
      role: "assistant",
      content: message.content === "" ? null : message.content,
      tool_calls: message.toolCalls.map((call) => ({
        id: call.id,
        type: "function",
        function: {
          name: call.name,
          arguments: JSON.stringify(call.arguments ?? {})
        }
      }))
    }
  }
  return { role: message.role, content: message.content }
}

function toOpenAITool(tool: ToolDefinition): Record<string, unknown> {
  return {
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters
    }
  }
}

export function toModelEvents(
  turn: ModelTurn,
  ctx: { runId: string; step: number; provider: string }
): ModelEvent[] {
  const events: ModelEvent[] = []
  if (turn.text !== "") {
    events.push({ type: "model.text", runId: ctx.runId, step: ctx.step, text: turn.text })
  }
  turn.toolCalls.forEach((call, index) => {
    events.push({
      type: "model.tool.intent",
      runId: ctx.runId,
      step: ctx.step,
      intentId: `intent_${ctx.step}_${index + 1}`,
      name: call.name,
      input: call.arguments,
      providerRef: { provider: ctx.provider, rawId: call.id }
    })
  })
  events.push({
    type: "model.final",
    runId: ctx.runId,
    step: ctx.step,
    reason: turn.toolCalls.length > 0 ? "tool_intent" : "stop",
    text: turn.text
  })
  return events
}

function parseToolCall(call: OpenAIToolCall, index: number): ToolCall {
  const raw = call.function?.arguments
  return {
    id: call.id ?? `call_${index + 1}`,
    name: call.function?.name ?? "",
    arguments: parseArguments(raw)
  }
}

function parseArguments(raw: unknown): unknown {
  if (typeof raw !== "string") return raw ?? {}
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return { _unparsed: raw }
  }
}
