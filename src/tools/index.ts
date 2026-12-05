import type { Tool } from "../types.js"
import { createBashTool } from "./bash.js"
import { createEditFileTool } from "./edit.js"
import { createGrepTool } from "./grep.js"
import { createReadFileTool } from "./read.js"
import { createWriteFileTool } from "./write.js"

export function createTools(workspace: string): Tool[] {
  return [
    createReadFileTool(workspace),
    createEditFileTool(workspace),
    createWriteFileTool(workspace),
    createGrepTool(workspace),
    createBashTool(workspace)
  ]
}
