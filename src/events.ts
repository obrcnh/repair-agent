import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs"
import path from "node:path"
import type { AgentEvent, EventRecord } from "./types.js"

export class JsonlLog {
  private seq = 0

  constructor(readonly file: string) {
    mkdirSync(path.dirname(file), { recursive: true })
  }

  continueAfter(seq: number): void {
    this.seq = seq
  }

  write(event: AgentEvent): EventRecord {
    this.seq += 1
    const record: EventRecord = {
      seq: this.seq,
      ts: new Date().toISOString(),
      event
    }
    appendFileSync(this.file, `${JSON.stringify(record)}\n`, "utf8")
    return record
  }
}

export function openLog(file: string): { log: JsonlLog; records: EventRecord[] } {
  if (!existsSync(file)) {
    throw new Error(`log not found: ${file}`)
  }
  const records = readJsonl(file)
  const log = new JsonlLog(file)
  log.continueAfter(records.at(-1)?.seq ?? 0)
  return { log, records }
}

export function readJsonl(file: string): EventRecord[] {
  const text = readFileSync(file, "utf8")
  const records: EventRecord[] = []
  for (const line of text.split("\n")) {
    const trimmed = line.trim()
    if (trimmed === "") continue
    records.push(JSON.parse(trimmed) as EventRecord)
  }
  return records
}
