import { existsSync, readFileSync } from "node:fs"

export function loadEnvFile(file: string): void {
  if (!existsSync(file)) return
  const text = readFileSync(file, "utf8")
  for (const line of text.split("\n")) {
    const trimmed = line.trim()
    if (trimmed === "" || trimmed.startsWith("#")) continue
    const eq = trimmed.indexOf("=")
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    let value = trimmed.slice(eq + 1).trim()
    if (
      (value.startsWith("\"") && value.endsWith("\"")) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    if (process.env[key] === undefined) {
      process.env[key] = value
    }
  }
}

export interface ProviderConfig {
  apiKey: string
  baseURL: string
  model: string
}

export function readProviderConfig(env: NodeJS.ProcessEnv = process.env): ProviderConfig {
  const apiKey = env.REPAIR_AGENT_API_KEY ?? env.OPENAI_API_KEY
  if (apiKey === undefined || apiKey === "") {
    throw new Error("Set REPAIR_AGENT_API_KEY or OPENAI_API_KEY.")
  }
  const baseURL = (env.REPAIR_AGENT_BASE_URL ?? "https://api.openai.com/v1").replace(/\/+$/, "")
  const model = env.REPAIR_AGENT_MODEL ?? "gpt-4.1-mini"
  return { apiKey, baseURL, model }
}
