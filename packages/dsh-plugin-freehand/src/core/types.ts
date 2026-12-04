import type {
  FileBlock,
  ImageBlock,
  MessageRoleMap,
  TextBlock,
  TokenUsage,
} from "@deepseek-ai/dsh-llm"

export type NodeKind = keyof MessageRoleMap

export type SurfaceNode = {
  [Kind in NodeKind]: {
    readonly seq: number
    readonly kind: Kind
    readonly message: MessageRoleMap[Kind]
  }
}[NodeKind]

export type ItemRole = "user" | "assistant" | "tool" | "developer"

export interface TextItemBlock {
  type: "text"
  text: string
}

export interface ReasoningItemBlock {
  type: "reasoning"
  text: string
}

export interface ImageRefItemBlock {
  type: "image"
  ref: string
}

export interface ImagePathItemBlock {
  type: "image"
  path: string
}

export interface FileRefItemBlock {
  type: "file"
  ref: string
}

export interface ToolCallItemBlock {
  type: "tool-call"
  id: string
  name: string
  arguments: string
}

export interface ToolAdditionItemBlock {
  type: "tool-addition"
  toolName: string
}

export interface ToolRemovalItemBlock {
  type: "tool-removal"
  toolName: string
}

export type WrittenBlock =
  | TextItemBlock
  | ReasoningItemBlock
  | ImageRefItemBlock
  | FileRefItemBlock
  | ToolCallItemBlock
  | ToolAdditionItemBlock
  | ToolRemovalItemBlock

export type EditedBlock = WrittenBlock | ImagePathItemBlock

export type TranscriptItem<Block = WrittenBlock> =
  | { id: string; role: "user" | "assistant" | "developer"; content: Block[] }
  | { id: string; role: "tool"; toolCallId: string; content: Block[] }

export interface TranscriptDocument {
  items: TranscriptItem[]
}

export type EditedItem =
  | { id: string | null; role: "user" | "assistant" | "developer"; content: EditedBlock[] }
  | { id: string | null; role: "tool"; toolCallId: string; content: EditedBlock[] }

export type TranscriptParseResult =
  | { ok: true; items: EditedItem[] }
  | { ok: false; reason: string }

export interface ImageFromPath {
  type: "image-from-path"
  path: string
}

export type UserContentBlock = TextBlock | ImageBlock | FileBlock | ImageFromPath

export type ToolResultContentBlock = TextBlock | ImageBlock | FileBlock

export type EditOperation =
  | {
      kind: "replace-tool-result"
      seq: number
      content: ToolResultContentBlock[]
    }
  | {
      kind: "replace-user"
      startSeq: number
      endSeq: number
      shadowedSeqs: number[]
      content: UserContentBlock[]
    }
  | {
      kind: "append-user"
      content: UserContentBlock[]
    }

export type ResolvedUserBlock = TextBlock | ImageBlock | FileBlock

export type ResolvedOperation =
  | Extract<EditOperation, { kind: "replace-tool-result" }>
  | {
      kind: "replace-user"
      startSeq: number
      endSeq: number
      shadowedSeqs: number[]
      content: ResolvedUserBlock[]
    }
  | {
      kind: "append-user"
      content: ResolvedUserBlock[]
    }

export interface ResolvedEdit {
  operations: ResolvedOperation[]
  counts: ItemCounts
}

export interface ItemCounts {
  before: number
  after: number
}

export interface EditPlan {
  operations: EditOperation[]
  counts: ItemCounts
}

export type EditPlanResult = { ok: true; plan: EditPlan } | { ok: false; reason: string }

export interface ModelPrice {
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
}

export type PriceTable = Readonly<Record<string, ModelPrice>>

export interface ModelRoute {
  provider: string
  model: string
}

export interface RouteTokens {
  inputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  outputTokens: number
}

export interface UsageState {
  modelCalls: number
  lastContextTokens: number
  lastRoute: ModelRoute | null
  startedAt: number | null
  byRoute: Record<string, RouteTokens>
}

export type UsageEvent =
  | { kind: "turn-start"; time: number }
  | { kind: "model-call"; route: ModelRoute; usage: TokenUsage | null }

export interface MeterTotals {
  modelCalls: number
  inputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  outputTokens: number
  lastContextTokens: number
  costUsd: number | null
}

export interface StatusLineInput {
  turn: number
  contextTokens: number
  contextWindow: number | null
  totalInputTokens: number
  cachedTokens: number
  outputTokens: number
  costUsd: number | null
  elapsedMs: number
}

export type BashOutcome =
  | { kind: "exited"; exitCode: number; durationMs: number }
  | { kind: "timed-out"; timeoutSeconds: number }

export interface BashResultInput {
  output: string
  outcome: BashOutcome
  maxChars: number
  fullOutputPath: string | null
}

export interface BashArguments {
  command: string
  timeoutSeconds: number
}

export type BashArgumentsResult =
  | { ok: true; arguments: BashArguments }
  | { ok: false; error: string }

export interface PromptInput {
  transcriptPath: string
  interactive: boolean
}

export interface EnvironmentFacts {
  cwd: string
  os: string
  machine: string
  shell: string
  commandShell: string
  date: string
  gitRoot: string | null
}

export interface InstructionFile {
  path: string
  text: string
}

export interface ContextBlockInput {
  environment: EnvironmentFacts
  userInstructions: InstructionFile | null
  projectInstructions: InstructionFile[]
  maxChars: number
}

export type ImageMediaType = "image/png" | "image/jpeg" | "image/gif" | "image/webp"

export interface SessionPaths {
  directory: string
  transcript: string
  output(callId: string): string
}
