import type { ContextBlockInput, EnvironmentFacts, InstructionFile, PromptInput } from "./types"

export const FREEHAND_PROMPT = [
  "You are a coding agent. You run inside a minimal framework: one loop that sends this conversation to you, executes the tools you call, and appends their results. Nothing else is decided for you. How you approach the task, how you use your context, and so on are all yours to manage. We do not restrict how you complete the task; your goal is to complete it as efficiently and accurately as possible, giving it your best effort.",
  "",
  "Tool: bash.",
  "",
  "Your editable context is stored in {transcript_path}. The framework writes it after every turn. You can edit it to remove, shorten or reorganize anything; if the file changes, your version is what gets sent next. Good context management should reduce overhead and remove irrelevant information from the context so you can stay more focused and do better work. To view an image, add it as {image_part} to {transcript_path}; you will see it on the next turn.",
  "",
  "After each turn the framework appends one line with the turn number, the current context size, tokens and cost so far, and elapsed time. When the task is done, reply without calling a tool: that reply ends the task, so say what was produced and where.",
  "",
].join("\n")

export const IMAGE_PART =
  'a user item with the block {"type": "image", "path": "/absolute/file.png"}'

export const TRANSCRIPT_RULES =
  'The file holds {"items": [...]}; each item has an "id", a "role" and "content" blocks. You can change the content of user and tool items and remove items. A removed item needs a kept user item next to it or one new user item (with no "id") in its place, and new user items can also go at the end. Keep every other item as it is and in its order, and remove a tool call only together with its result. If an edit breaks these rules, the framework says why and keeps the previous transcript.'

export const INTERACTIVE_NOTE =
  "\nThis is an interactive session with a person. A reply without a tool call ends your turn and is shown to them; their next message continues the session.\n"

export const PROJECT_FILE_NAMES = ["AGENTS.md", "CLAUDE.md"] as const

export function renderPrompt(input: PromptInput): string {
  const prompt = FREEHAND_PROMPT.replaceAll(
    "{transcript_path}",
    () => input.transcriptPath,
  ).replaceAll("{image_part}", () => IMAGE_PART)
  return `${prompt}\n${TRANSCRIPT_RULES}\n${input.interactive ? INTERACTIVE_NOTE : ""}`
}

export function contextBlock(input: ContextBlockInput): string {
  const parts = [`<environment>\n${environmentLines(input.environment)}\n</environment>`]
  if (input.userInstructions !== null) {
    parts.push(instructionPart(input.userInstructions, "user_instructions", input.maxChars))
  }
  for (const file of input.projectInstructions) {
    parts.push(instructionPart(file, "project_instructions", input.maxChars))
  }
  return `<context>\n${parts.join("\n")}\n</context>\n\n`
}

export function instructionDirectories(cwd: string, gitRoot: string | null): string[] {
  const start = withoutTrailingSlash(cwd)
  const root = gitRoot === null ? start : withoutTrailingSlash(gitRoot)
  const directories = [start]
  for (let parent = parentOf(start); parent !== null; parent = parentOf(parent)) {
    if (isWithin(parent, root)) directories.push(parent)
  }
  return directories.reverse()
}

function environmentLines(facts: EnvironmentFacts): string {
  const lines = [
    `cwd: ${facts.cwd}`,
    `os: ${facts.os} (${facts.machine})`,
    `shell: ${facts.shell} (commands run in ${facts.commandShell})`,
    `date: ${facts.date}`,
  ]
  if (facts.gitRoot !== null) lines.push(`git repository: ${facts.gitRoot}`)
  return lines.join("\n")
}

function instructionPart(file: InstructionFile, tag: string, maxChars: number): string {
  const characters = Array.from(file.text)
  const text =
    characters.length > maxChars
      ? `${characters.slice(0, maxChars).join("")}\n…[truncated; full file: ${file.path}]`
      : file.text
  return `<${tag} path="${file.path}">\n${text.trim()}\n</${tag}>`
}

function withoutTrailingSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, "") : path
}

function parentOf(path: string): string | null {
  if (path === "/") return null
  const index = path.lastIndexOf("/")
  return index <= 0 ? "/" : path.slice(0, index)
}

function isWithin(path: string, root: string): boolean {
  return path === root || path.startsWith(root === "/" ? "/" : `${root}/`)
}
