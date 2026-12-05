export interface ToolCall {
  id: string
  name: string
  arguments: unknown
}

export interface ModelMessage {
  role: "system" | "user" | "assistant" | "tool"
  content: string
  toolCalls?: ToolCall[]
  toolCallId?: string
}

export interface ModelTurn {
  text: string
  toolCalls: ToolCall[]
}

export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface ModelProvider {
  id: string
  complete(input: {
    messages: ModelMessage[]
    tools: ToolDefinition[]
    runId: string
    step: number
  }): Promise<ModelEvent[]>
}

export interface ToolResult {
  ok: boolean
  output: string
  exitCode?: number | null
  denied?: boolean
  reason?: string
}

export type ToolRisk = "read" | "write" | "exec"

export type ToolValidation =
  | { ok: true; input: unknown }
  | { ok: false; reason: string; output: string }

export interface Tool {
  name: string
  description: string
  parameters: Record<string, unknown>
  risk: ToolRisk
  validate(args: unknown): ToolValidation
  execute(args: unknown): Promise<ToolResult>
}

export type RunReason = "completed" | "max_steps" | "error"

interface EventBase {
  runId: string
}

export type AgentEvent = EventBase &
  (
    | {
        type: "run_started"
        workspace: string
        message: string
        maxSteps: number
        provider: string
      }
    | { type: "model_requested"; step: number; messageCount: number }
    | { type: "capabilities.visible"; step: number; names: string[] }
    | { type: "model_completed"; step: number; text: string; toolCalls: ToolCall[] }
    | { type: "tool_intent"; step: number; toolCallId: string; name: string; arguments: unknown }
    | { type: "tool_started"; step: number; toolCallId: string; name: string }
    | {
        type: "tool_denied"
        step: number
        toolCallId: string
        name: string
        reason: string
        output: string
      }
    | {
        type: "tool_finished"
        step: number
        toolCallId: string
        name: string
        ok: boolean
        output: string
        truncated: boolean
        originalLength: number
        artifactPath?: string
      }
    | {
        type: "context_truncated"
        step: number
        toolCallId: string
        name: string
        originalLength: number
        keptLength: number
        artifactPath?: string
      }
    | { type: "model.text"; step: number; text: string }
    | {
        type: "model.tool.intent"
        step: number
        intentId: string
        name: string
        input: unknown
        providerRef: { provider: string; rawId: string }
      }
    | { type: "model.final"; step: number; reason: "stop" | "tool_intent"; text: string }
    | { type: "intent.rejected"; step: number; intentId: string; name: string; reason: string; output: string }
    | { type: "intent.approved"; step: number; intentId: string; name: string; risk: ToolRisk }
    | { type: "execution.started"; step: number; intentId: string; name: string }
    | {
        type: "execution.finished"
        step: number
        intentId: string
        name: string
        ok: boolean
        exitCode: number | null
        output: string
        reason?: string
      }
    | {
        type: "observation.recorded"
        step: number
        intentId: string
        name: string
        ok: boolean
        output: string
        truncated: boolean
        originalLength: number
        exitCode: number | null
        artifactPath?: string
      }
    | { type: "verification.recorded"; step: number; ok: boolean; output: string }
    | { type: "run_finished"; reason: RunReason; text: string }
    | { type: "error"; message: string }
  )

export type ModelEvent = Extract<AgentEvent, { type: "model.text" | "model.tool.intent" | "model.final" }>

export interface EventRecord {
  seq: number
  ts: string
  event: AgentEvent
}
