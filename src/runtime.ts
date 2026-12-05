import path from "node:path"
import { openLog } from "./events.js"
import { resumeAgent, runAgent, type RunInput, type RunResult } from "./loop.js"
import { createRegistry } from "./registry.js"
import { createTools } from "./tools/index.js"
import type { AgentEvent, ModelProvider, Tool } from "./types.js"
import { realWorkspace } from "./workspace.js"

export interface RuntimeRunInput {
  message: string
  log: RunInput["log"]
  maxSteps?: number
  outputLimit?: number
  artifactDir?: string
  runId?: string
  onEvent?: (event: AgentEvent) => void
}

export interface RuntimeResumeInput {
  logFile: string
  maxSteps?: number
  outputLimit?: number
  artifactDir?: string
  onEvent?: (event: AgentEvent) => void
}

export function createAgentRuntime(options: { provider: ModelProvider; workspace: string; tools?: Tool[] }): {
  run(input: RuntimeRunInput): Promise<RunResult>
  resume(input: RuntimeResumeInput): Promise<RunResult>
} {
  const workspace = realWorkspace(options.workspace)
  const registry = createRegistry(options.tools ?? createTools(workspace))
  return {
    run(input) {
      return runAgent({
        ...input,
        provider: options.provider,
        workspace,
        registry
      })
    },
    resume(input) {
      const opened = openLog(input.logFile)
      const priorEvents = opened.records.map((record) => record.event)
      const started = priorEvents.find((event) => event.type === "run_started")
      if (started === undefined || started.type !== "run_started") {
        throw new Error("log has no run_started event")
      }
      if (realWorkspace(started.workspace) !== workspace) {
        throw new Error("log workspace does not match this runtime")
      }
      return resumeAgent({
        provider: options.provider,
        workspace,
        message: started.message,
        log: opened.log,
        registry,
        priorEvents,
        maxSteps: input.maxSteps,
        outputLimit: input.outputLimit,
        artifactDir: input.artifactDir ?? path.join(path.dirname(input.logFile), "artifacts"),
        onEvent: input.onEvent
      })
    }
  }
}
