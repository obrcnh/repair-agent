import { realpathSync, existsSync } from "node:fs"
import { spawn } from "node:child_process"
import path from "node:path"
import { realWorkspace } from "./workspace.js"

const OUTPUT_CAP = 100_000

export interface SandboxResult {
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  capped: boolean
}

export function nodeInstallPrefix(): string {
  return path.dirname(path.dirname(realpathSync(process.execPath)))
}

export function seatbeltProfile(workspace: string): string {
  const root = realWorkspace(workspace)
  const readPaths = [
    "/usr",
    "/bin",
    "/sbin",
    "/opt",
    "/opt/homebrew",
    "/System",
    "/Library",
    "/dev",
    "/Applications",
    "/usr/local",
    nodeInstallPrefix(),
    root
  ].filter((entry, index, all) => existsSync(entry) && all.indexOf(entry) === index)

  const readAllows = [
    `(allow file-read* (literal "/"))`,
    ...readPaths.map((entry) => `(allow file-read* (subpath ${schemeString(entry)}))`)
  ]
  const writeAllows = [
    `(allow file-write* (subpath ${schemeString(root)}))`,
    `(allow file-write* (subpath "/dev"))`
  ]

  return [
    "(version 1)",
    "(deny default)",
    "(allow process-exec)",
    "(allow process-fork)",
    "(allow signal (target self))",
    "(allow sysctl-read)",
    "(allow mach-lookup)",
    "(allow ipc-posix-sem)",
    "(allow ipc-posix-shm)",
    "(allow system-socket)",
    "(allow file-ioctl)",
    "(allow file-map-executable)",
    // Node lstats ancestors such as /private while resolving a file.
    // This allows stat everywhere. File contents stay on the allowlist below.
    "(allow file-read-metadata)",
    ...readAllows,
    ...writeAllows
  ].join("\n")
}

export function runInWorkspace(options: {
  workspace: string
  command: string
  timeoutMs: number
}): Promise<SandboxResult> {
  if (process.platform !== "darwin") {
    return Promise.resolve({
      exitCode: 1,
      stdout: "",
      stderr: "bash is sandboxed with sandbox-exec and currently supports macOS only.",
      timedOut: false,
      capped: false
    })
  }

  const workspace = realWorkspace(options.workspace)
  const profile = seatbeltProfile(workspace)
  const script = `set -o pipefail\n${options.command}`
  const child = spawn("/usr/bin/sandbox-exec", ["-p", profile, "/bin/bash", "-c", script], {
    cwd: workspace,
    env: sandboxEnv(workspace),
    detached: true,
    stdio: ["ignore", "pipe", "pipe"]
  })

  return collect(child, options.timeoutMs)
}

function sandboxEnv(workspace: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? "/usr/bin:/bin:/usr/sbin:/sbin",
    HOME: workspace,
    TMPDIR: path.join(workspace, ".tmp"),
    LANG: process.env.LANG ?? "C.UTF-8",
    TERM: "dumb"
  }
}

function schemeString(value: string): string {
  if (/["\\\n]/.test(value)) {
    throw new Error(`Unsupported path for sandbox profile: ${value}`)
  }
  return JSON.stringify(value)
}

function collect(child: ReturnType<typeof spawn>, timeoutMs: number): Promise<SandboxResult> {
  return new Promise((resolve) => {
    let stdout = ""
    let stderr = ""
    let timedOut = false
    let capped = false
    let settled = false

    const finish = (exitCode: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ exitCode, stdout, stderr, timedOut, capped })
    }

    const timer = setTimeout(() => {
      timedOut = true
      kill(child.pid)
    }, timeoutMs)

    child.stdout?.setEncoding("utf8")
    child.stderr?.setEncoding("utf8")
    child.stdout?.on("data", (chunk: string) => {
      stdout = appendCapped(stdout, chunk)
      if (stdout.length + stderr.length >= OUTPUT_CAP) {
        capped = true
        kill(child.pid)
      }
    })
    child.stderr?.on("data", (chunk: string) => {
      stderr = appendCapped(stderr, chunk)
      if (stdout.length + stderr.length >= OUTPUT_CAP) {
        capped = true
        kill(child.pid)
      }
    })
    child.on("error", (error) => {
      stderr = appendCapped(stderr, `${error.message}\n`)
      finish(1)
    })
    child.on("close", (code) => {
      if (capped) stderr = appendCapped(stderr, "\n...[output capped]\n")
      finish(code)
    })
  })
}

function appendCapped(current: string, chunk: string): string {
  if (current.length >= OUTPUT_CAP) return current
  return (current + chunk).slice(0, OUTPUT_CAP)
}

function kill(pid: number | undefined): void {
  if (pid === undefined) return
  try {
    process.kill(-pid, "SIGKILL")
  } catch {
    try {
      process.kill(pid, "SIGKILL")
    } catch {
      // The process already exited.
    }
  }
}
