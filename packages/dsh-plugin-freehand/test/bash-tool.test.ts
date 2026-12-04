import type { CollectedOutput } from "@deepseek-ai/dsh-shell"
import { ToolContextUnavailableError, type ToolRunContext } from "@deepseek-ai/dsh-tools"
import { describe, expect, it } from "vitest"
import { type BashCallPorts, createBashTool } from "../src/agent/bash-tool"
import type { CommandRun } from "../src/agent/command"

const STATUS =
  "[harness] turn 2 | context 10 tokens | total in 10 (cached 0) out 1 | 0.1 min elapsed"

function setup(run: CommandRun, options: { note?: string | null; full?: string | null } = {}) {
  const calls: string[] = []
  const ports: BashCallPorts = {
    writeTranscript: async () => {
      calls.push("write")
      return "written"
    },
    reconcileTranscript: async (written) => {
      calls.push(`reconcile ${written}`)
      return options.note ?? null
    },
    run: async (args) => {
      calls.push(`run ${args.command} ${args.timeoutSeconds}`)
      return run
    },
    readOutput: async (stdout: CollectedOutput) => {
      calls.push("output")
      return { output: stdout.text, fullOutputPath: options.full ?? null }
    },
    statusLine: async () => {
      calls.push("status")
      return STATUS
    },
  }
  const agents: unknown[] = []
  const tool = createBashTool({
    defaultTimeoutSeconds: 120,
    maxChars: 8,
    portsFor: (_exec, agent) => {
      agents.push(agent)
      return ports
    },
  })
  return { tool, calls, agents }
}

function exec(agent: unknown = AGENT): ToolRunContext {
  return {
    callId: "c1",
    rootCallId: "c1",
    name: "bash",
    arguments: {},
    agent,
    signal: new AbortController().signal,
    deferContext: () => {},
    concludeTurn: () => {},
  } as unknown as ToolRunContext
}

const AGENT = { id: "s1" }

const finished: CommandRun = {
  kind: "finished",
  exitCode: 0,
  durationMs: 1200,
  stdout: { text: "hello\n", truncated: false },
}

describe("bash tool", () => {
  it("has Freehand's schema", () => {
    const { tool } = setup(finished)
    expect(tool.name).toBe("bash")
    expect(tool.parameters).toEqual({
      type: "object",
      properties: {
        command: { type: "string" },
        timeout_s: { type: "integer", description: "seconds before the command is killed" },
      },
      required: ["command"],
      additionalProperties: false,
    })
    expect(tool.description).toContain("(default 120)")
    expect(tool.description).toContain(
      "When the host sandbox is on (read-only or workspace-write mode), processes started in the background stop when the command returns; to wait for a long job, give it a long timeout_s.",
    )
    expect(tool.description).toContain(
      "With full access, a job that should keep running can be started detached and logged to a file: nohup CMD > LOG 2>&1 &  then read LOG later.",
    )
    expect(tool.isConcurrencySafe).toBeUndefined()
  })

  it("writes the transcript, runs the command, checks the transcript and adds the status line", async () => {
    const { tool, calls, agents } = setup(finished, {
      note: "[harness] loaded your edited transcript.json (4 -> 3 items).",
    })
    const value = await tool.execute({ command: "echo hello" }, exec())
    expect(calls).toEqual(["write", "run echo hello 120", "output", "reconcile written", "status"])
    expect(agents).toEqual([AGENT])
    expect(value).toEqual({
      text: `hello\n[exit 0, 1.2s]\n[harness] loaded your edited transcript.json (4 -> 3 items).\n${STATUS}`,
      exitCode: 0,
      timedOut: false,
    })
  })

  it("cuts long output in the middle and names the saved file", async () => {
    const { tool } = setup(
      { ...finished, stdout: { text: "abcdefghijkl", truncated: false } },
      { full: "/s/output/c1.txt" },
    )
    const value = (await tool.execute({ command: "x" }, exec())) as { text: string }
    expect(value.text).toBe(
      `abcd\n…[4 chars truncated; full output: /s/output/c1.txt]…\nijkl\n[exit 0, 1.2s]\n${STATUS}`,
    )
  })

  it("reports a timeout", async () => {
    const { tool } = setup({
      kind: "timed-out",
      timeoutSeconds: 5,
      stdout: { text: "", truncated: false },
    })
    expect(await tool.execute({ command: "sleep 9", timeout_s: 5 }, exec())).toEqual({
      text: `[killed after 5s timeout]\n${STATUS}`,
      exitCode: null,
      timedOut: true,
    })
  })

  it("runs nothing for a bad timeout and says why", async () => {
    const { tool, calls } = setup(finished)
    expect(await tool.execute({ command: "ls", timeout_s: 0 }, exec())).toEqual({
      text: `bash: timeout_s must be between 1 and 86400 seconds, got 0; the command was not run\n${STATUS}`,
      exitCode: null,
      timedOut: false,
    })
    expect(calls).toEqual(["status"])
  })

  it("fails as aborted when the call is cancelled", async () => {
    const { tool, calls } = setup({ kind: "aborted" })
    await expect(tool.execute({ command: "sleep 9" }, exec())).rejects.toMatchObject({
      name: "AbortError",
      code: "ABORTED",
    })
    expect(calls).toEqual(["write", "run sleep 9 120"])
  })

  it("needs a calling agent", async () => {
    const { tool } = setup(finished)
    const call = { ...exec(), agent: undefined } as unknown as ToolRunContext
    await expect(tool.execute({ command: "ls" }, call)).rejects.toBeInstanceOf(
      ToolContextUnavailableError,
    )
  })

  it("renders its text for the model", () => {
    const { tool } = setup(finished)
    expect(tool.output.render({}, { text: "out", exitCode: 0, timedOut: false })).toEqual([
      { type: "text", text: "out" },
    ])
  })

  it("shows calls and results as terminal cards", () => {
    const { tool } = setup(finished)
    expect(tool.presentCall?.({ command: "ls -la" })).toEqual({ card: "terminal", title: "ls -la" })
    expect(tool.presentCall?.({})).toBeUndefined()
    const meta = tool.output.presentationMeta?.({}, { text: "out", exitCode: 3, timedOut: false })
    expect(meta).toEqual({ exitCode: 3, timedOut: false })
    const content = [{ type: "text" as const, text: "out\n[exit 3, 0.1s]" }]
    expect(tool.presentResult?.({ command: "x" }, { content, isError: false, meta })).toEqual({
      card: "terminal",
      output: "out\n[exit 3, 0.1s]",
      exitCode: 3,
    })
    expect(
      tool.presentResult?.(
        { command: "x" },
        { content, isError: false, meta: { exitCode: null, timedOut: true } },
      ),
    ).toEqual({ card: "terminal", output: "out\n[exit 3, 0.1s]" })
    expect(tool.presentResult?.({ command: "x" }, { content, isError: true })).toBeUndefined()
  })
})
