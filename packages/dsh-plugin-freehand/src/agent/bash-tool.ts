import type { Agent } from "@deepseek-ai/dsh-agent"
import { HarnessError } from "@deepseek-ai/dsh-llm"
import type { CollectedOutput } from "@deepseek-ai/dsh-shell"
import {
  TOOL_ABORTED,
  ToolContextUnavailableError,
  type ToolDefinition,
  type ToolResult,
  type ToolResultView,
  type ToolRunContext,
} from "@deepseek-ai/dsh-tools"
import { formatBashResult, validateBashArguments } from "../core/bash-output"
import type { BashArguments, BashOutcome } from "../core/types"
import type { CommandRun } from "./command"
import type { CommandOutput } from "./output"

export interface BashCallPorts {
  writeTranscript(): Promise<string>
  reconcileTranscript(written: string): Promise<string | null>
  run(args: BashArguments): Promise<CommandRun>
  readOutput(stdout: CollectedOutput): Promise<CommandOutput>
  statusLine(): Promise<string>
}

export interface BashToolDeps {
  readonly defaultTimeoutSeconds: number
  readonly maxChars: number
  portsFor(exec: ToolRunContext, agent: Agent): BashCallPorts
}

export interface BashValue {
  text: string
  exitCode: number | null
  timedOut: boolean
}

interface BashMeta {
  exitCode: number | null
  timedOut: boolean
}

export function createBashTool(deps: BashToolDeps): ToolDefinition {
  return {
    name: "bash",
    description: bashDescription(deps.defaultTimeoutSeconds),
    parameters: {
      type: "object",
      properties: {
        command: { type: "string" },
        timeout_s: { type: "integer", description: "seconds before the command is killed" },
      },
      required: ["command"],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["text", "exitCode", "timedOut"],
        properties: {
          text: { type: "string" },
          exitCode: { oneOf: [{ type: "integer" }, { type: "null" }] },
          timedOut: { type: "boolean" },
        },
      },
      render: (_args, value) => [{ type: "text", text: (value as unknown as BashValue).text }],
      presentationMeta: (_args, value) => {
        const { exitCode, timedOut } = value as unknown as BashValue
        return { exitCode, timedOut }
      },
    },
    execute: async (args, exec) => {
      const agent = exec.agent
      if (agent === undefined) {
        throw new ToolContextUnavailableError("bash: this tool needs a calling agent session")
      }
      const value: BashValue = await runBash(deps, deps.portsFor(exec, agent), args)
      return value
    },
    presentCall: (args) => {
      const command = commandOf(args)
      return command === null ? undefined : { card: "terminal", title: command }
    },
    presentResult: (_args, result) => presentResult(result),
  }
}

async function runBash(
  deps: BashToolDeps,
  ports: BashCallPorts,
  args: unknown,
): Promise<BashValue> {
  const validated = validateBashArguments(args, deps.defaultTimeoutSeconds)
  if (!validated.ok) {
    return {
      text: `${validated.error}\n${await ports.statusLine()}`,
      exitCode: null,
      timedOut: false,
    }
  }
  const written = await ports.writeTranscript()
  const run = await ports.run(validated.arguments)
  if (run.kind === "aborted") throw toolAborted()
  const output = await ports.readOutput(run.stdout)
  const result = formatBashResult({
    output: output.output,
    outcome: outcomeOf(run),
    maxChars: deps.maxChars,
    fullOutputPath: output.fullOutputPath,
  })
  const note = await ports.reconcileTranscript(written)
  const status = await ports.statusLine()
  return {
    text: [result, note, status].filter((part) => part !== null).join("\n"),
    exitCode: run.kind === "finished" ? run.exitCode : null,
    timedOut: run.kind === "timed-out",
  }
}

function outcomeOf(run: Exclude<CommandRun, { kind: "aborted" }>): BashOutcome {
  return run.kind === "finished"
    ? { kind: "exited", exitCode: run.exitCode, durationMs: run.durationMs }
    : { kind: "timed-out", timeoutSeconds: run.timeoutSeconds }
}

function bashDescription(defaultTimeoutSeconds: number): string {
  return (
    "Run a bash command (bash -c) in the working directory of the session. Returns combined stdout+stderr and the " +
    `exit code; the command and the processes it started are killed after timeout_s seconds (default ${defaultTimeoutSeconds}). ` +
    "When the host sandbox is on (read-only or workspace-write mode), processes started in the background stop when the command returns; to wait for a long job, give it a long timeout_s. " +
    "With full access, a job that should keep running can be started detached and logged to a file: nohup CMD > LOG 2>&1 &  then read LOG later."
  )
}

function toolAborted(): HarnessError {
  const error = new HarnessError("tool call aborted", TOOL_ABORTED)
  error.name = "AbortError"
  return error
}

function commandOf(args: unknown): string | null {
  if (typeof args !== "object" || args === null) return null
  const command = (args as { command?: unknown }).command
  return typeof command === "string" ? command : null
}

function presentResult(result: ToolResult): ToolResultView | undefined {
  const block = result.content[0]
  if (result.isError || result.content.length !== 1 || block?.type !== "text") return undefined
  const meta = result.meta as BashMeta | undefined
  const exitCode = meta?.exitCode ?? null
  return {
    card: "terminal",
    output: block.text,
    ...(exitCode === null ? {} : { exitCode }),
  }
}
