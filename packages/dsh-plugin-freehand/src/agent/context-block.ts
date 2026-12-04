import { contextBlock, instructionDirectories, PROJECT_FILE_NAMES } from "../core/prompt"
import type { EnvironmentFacts, InstructionFile } from "../core/types"

export interface ContextPorts {
  readonly userInstructionsPath: string
  fileText(path: string): Promise<string | null>
  exists(path: string): Promise<boolean>
  environment(cwd: string, gitRoot: string | null): EnvironmentFacts
}

export async function gatherContextBlock(
  ports: ContextPorts,
  cwd: string,
  maxChars: number,
): Promise<string> {
  const gitRoot = await findGitRoot(ports, cwd)
  const projectInstructions: InstructionFile[] = []
  for (const directory of instructionDirectories(cwd, gitRoot)) {
    const file = await firstFile(ports, directory)
    if (file !== null) projectInstructions.push(file)
  }
  return contextBlock({
    environment: ports.environment(cwd, gitRoot),
    userInstructions: await instructionFile(ports, ports.userInstructionsPath),
    projectInstructions,
    maxChars,
  })
}

async function findGitRoot(ports: ContextPorts, cwd: string): Promise<string | null> {
  for (let directory: string | null = cwd; directory !== null; directory = parentOf(directory)) {
    if (await ports.exists(joinPath(directory, ".git"))) return directory
  }
  return null
}

async function firstFile(ports: ContextPorts, directory: string): Promise<InstructionFile | null> {
  for (const name of PROJECT_FILE_NAMES) {
    const file = await instructionFile(ports, joinPath(directory, name))
    if (file !== null) return file
  }
  return null
}

async function instructionFile(ports: ContextPorts, path: string): Promise<InstructionFile | null> {
  const text = await ports.fileText(path)
  return text === null ? null : { path, text }
}

function joinPath(directory: string, name: string): string {
  return directory === "/" ? `/${name}` : `${directory}/${name}`
}

function parentOf(path: string): string | null {
  if (path === "/") return null
  const index = path.lastIndexOf("/")
  return index <= 0 ? "/" : path.slice(0, index)
}
