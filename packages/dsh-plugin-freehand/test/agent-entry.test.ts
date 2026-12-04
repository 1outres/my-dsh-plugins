import type { ToolDefinition, ToolRestriction, ToolRunContext } from "@deepseek-ai/dsh-tools"
import { describe, expect, it } from "vitest"
import type { HostFiles, HostPorts } from "../src/agent/host"
import { inject, name, wireAgentEntry } from "../src/agent/plugin"
import { Config } from "../src/config"
import { renderTranscript } from "../src/core/transcript"
import { assistant, call, system, text, user } from "./nodes"
import { fakeSession } from "./session-support"

type Listener = (...args: never[]) => unknown

function hostOf(store: Map<string, string>): HostPorts {
  const files: HostFiles = {
    read: async (path) => store.get(path) ?? null,
    write: async (path, value) => {
      store.set(path, value)
    },
    copy: async () => {},
    size: async () => 0,
    readRange: async () => "",
    readBytes: async () => new Uint8Array(),
    exists: async () => false,
    fileText: async (path) => store.get(path) ?? null,
  }
  return {
    root: "/h/freehand",
    userInstructionsPath: "/h/AGENTS.md",
    files,
    clock: { now: () => 60_000, after: () => () => {} },
    signalNumber: () => 15,
    environment: (cwd, gitRoot) => ({
      cwd,
      os: "Linux 6",
      machine: "x86_64",
      shell: "bash",
      commandShell: "bash -c",
      date: "2026-12-04",
      gitRoot,
    }),
  }
}

function setup() {
  const log: string[] = []
  const store = new Map<string, string>()
  const listeners = new Map<string, { listener: Listener; options?: object }>()
  const registered: ToolDefinition[] = []
  const agentTools: ToolDefinition[] = []
  const restrictions: ToolRestriction[] = []
  const cleanups: (() => void)[] = []
  const nodes = [system(0, "prompt"), user(1, text("task")), assistant(2, call("c1", "echo hi"))]
  const session = { ...fakeSession(nodes), id: "s1", append: () => [] }
  const agent = {
    id: "s1",
    session,
    ctx: {
      tools: {
        register: (tool: ToolDefinition) => {
          agentTools.push(tool)
          return () => log.push("agent tool released")
        },
      },
    },
  }
  const ctx = {
    sessionProjections: {
      register: async () => ({
        stateOf: () => ({
          modelCalls: 1,
          lastContextTokens: 10,
          lastRoute: null,
          startedAt: 0,
          byRoute: {},
        }),
      }),
    },
    systemPrompt: {
      section: () => () => {},
      context: () => () => {},
      suppressRuntimeContext: () => {
        log.push("suppressed")
        return () => {}
      },
      getSectionOrder: () => 0,
      getContextOrder: () => 100,
    },
    tools: {
      restrict: (restriction: ToolRestriction) => {
        restrictions.push(restriction)
        return () => {}
      },
      register: (tool: ToolDefinition) => {
        registered.push(tool)
        return () => {}
      },
    },
    sandboxPolicy: {
      registerWritableRoot: (_session: unknown, directory: string) => {
        log.push(`writable ${directory}`)
        return () => log.push(`released ${directory}`)
      },
      resolve: () => ({ mode: "workspace-write" }),
    },
    shell: {
      resolve: (request: object) => ({ ...request, timeoutMs: 1, stdoutMaxBytes: 1 }),
      execute: async () => ({
        result: async () => ({
          exitCode: 0,
          signal: null,
          timedOut: false,
          aborted: false,
          timeoutMs: 1,
          stdout: { text: "hi\n", truncated: false },
          stderr: { text: "", truncated: false },
        }),
      }),
    },
    shellEnv: { collect: () => ({}) },
    workingDirectory: { ensure: async () => "/work" },
    llm: { resolveModelInfo: async () => ({}) },
    attachments: {},
    tokenMeter: { estimateMessage: () => 1 },
    on: (event: string, listener: Listener, options?: object) => {
      listeners.set(event, { listener, ...(options === undefined ? {} : { options }) })
      return () => {}
    },
    effect: (execute: () => () => void) => {
      cleanups.push(execute())
      return () => {}
    },
  }
  return {
    ctx,
    log,
    store,
    listeners,
    registered,
    agentTools,
    restrictions,
    cleanups,
    agent,
    nodes,
  }
}

describe("agent entry", () => {
  it("declares the services it needs", () => {
    expect(name).toBe("freehand-agent")
    expect(inject).toEqual([
      "tools",
      "systemPrompt",
      "shell",
      "shellEnv",
      "workingDirectory",
      "sandboxPolicy",
      "attachments",
      "tokenMeter",
      "sessionProjections",
      "llm",
    ])
  })

  it("hides every host tool and keeps a bash copy in the preset scope", async () => {
    const setupResult = setup()
    await wireAgentEntry(setupResult.ctx as never, Config({}), hostOf(setupResult.store))
    expect(setupResult.restrictions).toEqual([{ allow: [] }])
    expect(setupResult.registered.map((tool) => tool.name)).toEqual(["bash"])
    expect(setupResult.log).toContain("suppressed")
    expect(setupResult.listeners.get("agent/pre-step")?.options).toEqual({ prepend: true })
  })

  it("gives each running agent its own bash and a writable session directory", async () => {
    const { ctx, store, listeners, agentTools, log, cleanups, agent } = setup()
    await wireAgentEntry(ctx as never, Config({}), hostOf(store))
    const status = listeners.get("agent/status")?.listener as (payload: object) => void
    status({ agent, status: "running" })
    status({ agent, status: "running" })
    expect(agentTools.map((tool) => tool.name)).toEqual(["bash"])
    expect(log).toContain("writable /h/freehand/s1")
    for (const cleanup of cleanups) cleanup()
    expect(log).toContain("released /h/freehand/s1")
    expect(log).toContain("agent tool released")
  })

  it("runs a command for the agent and writes its transcript first", async () => {
    const { ctx, store, agent, registered, nodes } = setup()
    await wireAgentEntry(ctx as never, Config({}), hostOf(store))
    const tool = registered[0] as ToolDefinition
    const value = (await tool.execute({ command: "echo hi" }, {
      callId: "c1",
      agent,
      signal: new AbortController().signal,
      deferContext: () => {},
    } as unknown as ToolRunContext)) as { text: string }
    expect(store.get("/h/freehand/s1/transcript.json")).toBe(renderTranscript(nodes))
    expect(value.text).toBe(
      "hi\n[exit 0, 0.0s]\n[harness] turn 1 | context 10 tokens | total in 0 (cached 0) out 0 | $0.00 | 1.0 min elapsed",
    )
  })
})
