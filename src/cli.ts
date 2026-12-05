import path from "node:path"
import { parseArgs } from "node:util"
import { loadEnvFile, readProviderConfig } from "./env.js"
import { JsonlLog, openLog } from "./events.js"
import { createOpenAICompatibleProvider } from "./provider.js"
import { createAgentRuntime } from "./runtime.js"
import { formatReplay } from "./replay.js"
import type { AgentEvent } from "./types.js"

const HELP = `repair-agent

用法
  npm run repair -- run --workspace <目录> --message <任务> [--max-steps 15] [--log <文件>]
  npm run repair -- resume --log <文件> [--max-steps 15]
  npm run repair -- replay --log <文件>

环境变量
  REPAIR_AGENT_API_KEY   模型密钥，也可复用 OPENAI_API_KEY
  REPAIR_AGENT_BASE_URL  默认 https://api.openai.com/v1
  REPAIR_AGENT_MODEL     默认 gpt-4.1-mini

日志写在 runs/<runId>/events.jsonl。过长的工具输出会截断后交给模型，全文留在同目录的 artifacts/。
`

async function main(): Promise<void> {
  loadEnvFile(path.join(process.cwd(), ".env"))
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      workspace: { type: "string" },
      message: { type: "string" },
      "max-steps": { type: "string" },
      log: { type: "string" },
      help: { type: "boolean", short: "h", default: false }
    }
  })

  if (values.help || positionals.length === 0) {
    console.log(HELP)
    process.exit(values.help ? 0 : 1)
  }

  const command = positionals[0]
  if (command === "resume") {
    if (values.log === undefined) {
      throw new Error("resume 需要 --log <文件>")
    }
    const opened = openLog(values.log)
    const started = opened.records.find((record) => record.event.type === "run_started")
    if (started === undefined || started.event.type !== "run_started") {
      throw new Error("日志里没有 run_started")
    }
    const maxSteps = values["max-steps"] === undefined ? undefined : Number(values["max-steps"])
    if (maxSteps !== undefined && (!Number.isInteger(maxSteps) || maxSteps < 1)) {
      throw new Error("--max-steps 必须是正整数")
    }
    const runtime = createAgentRuntime({
      provider: createOpenAICompatibleProvider(readProviderConfig()),
      workspace: started.event.workspace
    })
    const result = await runtime.resume({
      logFile: values.log,
      maxSteps,
      onEvent: printEvent
    })
    console.error(`\nlog: ${result.logFile}`)
    console.error(`reason: ${result.reason}`)
    console.log(result.text)
    if (result.reason === "error") process.exitCode = 1
    if (result.reason === "max_steps") process.exitCode = 2
    return
  }
  if (command === "replay") {
    if (values.log === undefined) {
      throw new Error("replay 需要 --log <文件>")
    }
    console.log(formatReplay(values.log))
    return
  }
  if (command !== "run") {
    throw new Error(`未知命令: ${command}`)
  }
  if (values.workspace === undefined || values.message === undefined) {
    throw new Error("run 需要 --workspace <目录> 和 --message <任务>")
  }

  const maxSteps = Number(values["max-steps"] ?? "15")
  if (!Number.isInteger(maxSteps) || maxSteps < 1) {
    throw new Error("--max-steps 必须是正整数")
  }

  const config = readProviderConfig()
  const runId = crypto.randomUUID()
  const logFile = values.log ?? path.join(process.cwd(), "runs", runId, "events.jsonl")
  const artifactDir = path.join(path.dirname(logFile), "artifacts")
  const log = new JsonlLog(logFile)
  const runtime = createAgentRuntime({
    provider: createOpenAICompatibleProvider(config),
    workspace: path.resolve(values.workspace)
  })
  const result = await runtime.run({
    message: values.message,
    maxSteps,
    log,
    artifactDir,
    runId,
    onEvent: printEvent
  })

  console.error(`\nlog: ${result.logFile}`)
  console.error(`reason: ${result.reason}`)
  console.log(result.text)
  if (result.reason === "error") process.exitCode = 1
  if (result.reason === "max_steps") process.exitCode = 2
}

function printEvent(event: AgentEvent): void {
  if (event.type === "capabilities.visible") {
    console.error(`step ${event.step} visible: ${event.names.length === 0 ? "(none)" : event.names.join(", ")}`)
  } else if (event.type === "model.tool.intent") {
    console.error(`step ${event.step} intent: ${event.name}`)
  } else if (event.type === "model.final" && event.reason === "stop") {
    console.error(`step ${event.step} answer`)
  } else if (event.type === "intent.rejected") {
    console.error(`step ${event.step} ${event.name} rejected: ${event.reason}`)
  } else if (event.type === "observation.recorded" && event.output.startsWith("中断：")) {
    console.error(`step ${event.step} ${event.name} interrupted`)
  } else if (event.type === "verification.recorded") {
    console.error(`step ${event.step} verify ${event.ok ? "ok" : "failed"}`)
  } else if (event.type === "execution.finished") {
    console.error(`step ${event.step} ${event.name} ${event.ok ? "ok" : "failed"} exit=${event.exitCode === null ? "null" : String(event.exitCode)}`)
  } else if (event.type === "error") {
    console.error(`error: ${event.message}`)
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
