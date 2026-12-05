import { connect } from "node:net"
import { createScope } from "@deepseek-ai/dsh-scope"
import type { ToolDefinition, ToolRestriction, ToolRunContext } from "@deepseek-ai/dsh-tools"
import { describe, expect, it } from "vitest"
import type { HostFiles, HostPorts } from "../src/agent/host"
import { inject, name, wireAgentEntry } from "../src/agent/plugin"
import { Config } from "../src/config"
import { renderTranscript } from "../src/core/transcript"
import { assistant, call, system, text, user } from "./nodes"
import { fakeSession } from "./session-support"

type Listener = (...args: never[]) => unknown

const BRIDGE_TOOL = {
  name: "web_search",
  description: "Search the web.",
  parameters: { type: "object" },
  output: { schema: { type: "object" }, render: () => [{ type: "text", text: "" }] },
  execute: async () => ({}),
} as unknown as ToolDefinition

function hostOf(store: Map<string, string>, options: SetupOptions = {}): HostPorts {
  const files: HostFiles = {
    readBytes: async () => new Uint8Array(),
    exists: async () => false,
    isFile: async () => false,
    fileText: async (path) => store.get(path) ?? null,
  }
  return {
    root: "/h/freehand",
    userInstructionPaths: ["/h/AGENTS.md"],
    files,
    own: {
      read: async (path) => {
        const text = store.get(path)
        return text === undefined ? { kind: "missing" } : { kind: "text", text }
      },
      write: async (path, value) => {
        if (options.failTranscript === true && path.endsWith("/transcript.json")) {
          throw new Error("disk full")
        }
        store.set(path, value)
      },
      writeExecutable: async (path, value) => {
        if (options.failScript === true) throw new Error("read-only home")
        store.set(path, value)
      },
      copy: async () => {},
      size: async () => 0,
      readRange: async () => "",
    },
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

interface SetupOptions {
  failScript?: boolean
  failTranscript?: boolean
  readonly unscoped?: boolean
}

function setup(options: SetupOptions = {}) {
  const log: string[] = []
  const errors: string[] = []
  const infos: string[] = []
  const shellRequests: { command: string; env?: Record<string, string> }[] = []
  const store = new Map<string, string>()
  const listeners = new Map<string, { listener: Listener; options?: object }>()
  const registered: ToolDefinition[] = []
  const agentTools: ToolDefinition[] = []
  const agentContexts: string[] = []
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
      systemPrompt: {
        context: (entry: { name: string }) => {
          agentContexts.push(entry.name)
          return () => log.push("agent context released")
        },
        getContextOrder: () => 100,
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
      definitions: () => [BRIDGE_TOOL],
      executable: (name: string) => (name === BRIDGE_TOOL.name ? BRIDGE_TOOL : undefined),
    },
    logger: {
      warn: () => {},
      error: (message: string) => errors.push(message),
      info: (message: string) => infos.push(message),
    },
    sandboxPolicy: {
      registerWritableRoot: (_session: unknown, directory: string) => {
        log.push(`writable ${directory}`)
        return () => log.push(`released ${directory}`)
      },
      resolve: () => ({ mode: "workspace-write" }),
    },
    shell: {
      resolve: (request: { command: string; env?: Record<string, string> }) => {
        shellRequests.push(request)
        return { ...request, timeoutMs: 1, stdoutMaxBytes: 1 }
      },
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
    workingDirectory: { ensure: async () => "/work", get: () => "/work" },
    llm: { resolveModelInfo: async () => ({}) },
    skills: { list: async () => [] },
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
    ctx: options.unscoped === true ? ctx : withScope(ctx),
    log,
    errors,
    infos,
    store,
    shellRequests,
    options,
    listeners,
    registered,
    agentTools,
    agentContexts,
    restrictions,
    cleanups,
    agent,
    nodes,
  }
}

function withScope(ctx: object): object {
  const fiber = {
    ctx: { extend: (values: object) => Object.assign(Object.create(ctx), values) },
  }
  return createScope({ plugin: () => fiber } as never, {}).ctx
}

function execRequest(agent: unknown): ToolRunContext {
  return {
    callId: "c1",
    rootCallId: "c1",
    name: "bash",
    arguments: {},
    agent,
    token: Symbol("bash"),
    signal: new AbortController().signal,
    deferContext: () => {},
    concludeTurn: () => {},
  } as unknown as ToolRunContext
}

function connectTo(url: string): Promise<void> {
  const [host, port] = url.split(":") as [string, string]
  return new Promise((resolve, reject) => {
    const socket = connect(Number(port), host)
    socket.on("connect", () => {
      socket.destroy()
      resolve()
    })
    socket.on("error", reject)
  })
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
      "agents",
      "sessionProjections",
      "llm",
      "skills",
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
    const { ctx, store, listeners, agentTools, agentContexts, log, cleanups, agent } = setup()
    await wireAgentEntry(ctx as never, Config({}), hostOf(store))
    const status = listeners.get("agent/status")?.listener as (payload: object) => void
    status({ agent, status: "running" })
    status({ agent, status: "running" })
    expect(agentTools.map((tool) => tool.name)).toEqual(["bash"])
    expect(agentContexts).toEqual(["subagent:identity"])
    expect(log).toContain("writable /h/freehand/s1")
    for (const cleanup of cleanups) cleanup()
    expect(log).toContain("released /h/freehand/s1")
    expect(log).toContain("agent tool released")
    expect(log).toContain("agent context released")
  })

  it("gives each command its own bridge and closes it afterwards", async () => {
    const { ctx, store, agent, registered, shellRequests } = setup()
    await wireAgentEntry(ctx as never, Config({}), hostOf(store))
    const tool = registered[0] as ToolDefinition
    await tool.execute({ command: "echo hi" }, execRequest(agent))
    const environment = shellRequests[0]?.env
    expect(environment?.FREEHAND_TOOLS_URL).toMatch(/^127\.0\.0\.1:\d+$/)
    expect(environment?.FREEHAND_TOOLS_TICKET).toMatch(/^[0-9a-f]{64}$/)
    expect(environment?.PATH).toContain("/h/freehand/.bridge/bin")
    expect(store.get("/h/freehand/.bridge/bin/freehand-tools")).toContain("#!/bin/bash")
    await expect(connectTo(environment?.FREEHAND_TOOLS_URL as string)).rejects.toThrow()
  })

  it("still runs the command when the bridge cannot start and says why", async () => {
    const { ctx, store, agent, registered, shellRequests, options, errors } = setup({
      failScript: true,
    })
    await wireAgentEntry(ctx as never, Config({}), hostOf(store, options))
    expect(errors).toEqual(["freehand: the tools bridge did not start: read-only home"])
    const tool = registered[0] as ToolDefinition
    const value = (await tool.execute({ command: "echo hi" }, execRequest(agent))) as {
      text: string
    }
    expect(value.text).toContain("[harness] tools bridge: read-only home")
    expect(shellRequests[0]?.env).toEqual({})
    expect(errors).toHaveLength(1)
  })

  it("starts the bridge again on the next command after a failure", async () => {
    const options: SetupOptions = { failScript: true }
    const { ctx, store, agent, registered, shellRequests, errors, infos } = setup()
    await wireAgentEntry(ctx as never, Config({}), hostOf(store, options))
    const tool = registered[0] as ToolDefinition
    await tool.execute({ command: "echo one" }, execRequest(agent))
    expect(shellRequests[0]?.env).toEqual({})
    options.failScript = false
    const second = (await tool.execute({ command: "echo two" }, execRequest(agent))) as {
      text: string
    }
    expect(shellRequests[1]?.env?.FREEHAND_TOOLS_URL).toMatch(/^127\.0\.0\.1:\d+$/)
    expect(second.text).toContain(
      "[harness] tools bridge: it works now; run `freehand-tools list` to see the tools.",
    )
    expect(errors).toEqual(["freehand: the tools bridge did not start: read-only home"])
    expect(infos).toEqual(["freehand: the tools bridge works now"])
  })

  it("does not start the bridge without a scope and says why", async () => {
    const { ctx, store, agent, registered, shellRequests, errors } = setup({ unscoped: true })
    await wireAgentEntry(ctx as never, Config({}), hostOf(store))
    const message = "the plugin has no scope, so it cannot see the tools of the preset"
    expect(errors).toEqual([`freehand: the tools bridge did not start: ${message}`])
    const tool = registered[0] as ToolDefinition
    const value = (await tool.execute({ command: "echo hi" }, execRequest(agent))) as {
      text: string
    }
    expect(value.text).toContain(`[harness] tools bridge: ${message}`)
    expect(shellRequests[0]?.env).toEqual({})
  })

  it("shows a bridge start failure in the first message", async () => {
    const { ctx, store, agent, listeners, options, registered } = setup({ failScript: true })
    await wireAgentEntry(ctx as never, Config({}), hostOf(store, options))
    const emptyAgent = {
      ...agent,
      session: { ...agent.session, surface: { ...agent.session.surface, nodes: [] } },
    }
    const preStep = listeners.get("agent/pre-step")?.listener as (
      payload: { agent: unknown; signal: AbortSignal },
      next: () => Promise<{ kind: "enter"; messages: { content: { text: string }[] }[] }>,
    ) => Promise<{ messages: { content: { text: string }[] }[] }>
    const decision = await preStep(
      { agent: emptyAgent, signal: new AbortController().signal },
      async () => ({ kind: "enter", messages: [] }),
    )
    const texts = decision.messages.map((message) => message.content[0]?.text)
    expect(texts.some((text) => text?.includes("[harness] tools bridge: read-only home"))).toBe(
      true,
    )
    const tool = registered[0] as ToolDefinition
    const value = (await tool.execute({ command: "echo hi" }, execRequest(agent))) as {
      text: string
    }
    expect(value.text).not.toContain("[harness] tools bridge")
  })

  it("leaves the command alone when the bridge is off", async () => {
    const { ctx, store, agent, registered, shellRequests } = setup()
    await wireAgentEntry(ctx as never, Config({ bridge: { enabled: false } }), hostOf(store))
    const tool = registered[0] as ToolDefinition
    const value = (await tool.execute({ command: "echo hi" }, execRequest(agent))) as {
      text: string
    }
    expect(shellRequests[0]?.env).toEqual({})
    expect(value.text).not.toContain("tools bridge")
  })

  it("reports a transcript sync failure once until it recovers", async () => {
    const { ctx, store, listeners, agent } = setup()
    const options: SetupOptions = { failTranscript: true }
    await wireAgentEntry(ctx as never, Config({}), hostOf(store, options))
    const preStep = listeners.get("agent/pre-step")?.listener as (
      payload: { agent: unknown; signal: AbortSignal },
      next: () => Promise<{ kind: "enter"; messages: unknown[] }>,
    ) => Promise<{ messages: { content: { text: string }[] }[] }>
    const run = () =>
      preStep({ agent, signal: new AbortController().signal }, async () => ({
        kind: "enter",
        messages: [],
      }))
    const first = await run()
    expect(first.messages.map((message) => message.content[0]?.text)).toContain(
      "[harness] syncing transcript.json failed: disk full",
    )
    const second = await run()
    expect(second.messages.map((message) => message.content[0]?.text)).not.toContain(
      "[harness] syncing transcript.json failed: disk full",
    )
    options.failTranscript = false
    await run()
    options.failTranscript = true
    const third = await run()
    expect(third.messages.map((message) => message.content[0]?.text)).toContain(
      "[harness] syncing transcript.json failed: disk full",
    )
  })

  it("writes the whole conversation to transcript.json when the agent goes idle", async () => {
    const { ctx, store, listeners, agent, nodes } = setup()
    await wireAgentEntry(ctx as never, Config({}), hostOf(store))
    const status = listeners.get("agent/status")?.listener as (payload: object) => void
    status({ agent, status: "idle" })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(store.get("/h/freehand/s1/transcript.json")).toBe(renderTranscript(nodes))
    expect(store.has("/h/freehand/s1.state.json")).toBe(true)
  })

  it("runs a command for the agent and writes its transcript without the running call", async () => {
    const { ctx, store, agent, registered, nodes } = setup()
    await wireAgentEntry(ctx as never, Config({}), hostOf(store))
    const tool = registered[0] as ToolDefinition
    const value = (await tool.execute({ command: "echo hi" }, {
      callId: "c1",
      agent,
      signal: new AbortController().signal,
      deferContext: () => {},
    } as unknown as ToolRunContext)) as { text: string }
    expect(store.get("/h/freehand/s1/transcript.json")).toBe(renderTranscript(nodes.slice(0, 2)))
    expect(value.text).toBe(
      "hi\n[exit 0, 0.0s]\n[harness] sandbox mode: workspace-write (commands can write in the workspace and in the folder of transcript.json).\n[harness] turn 1 | context 10 tokens | total in 0 (cached 0) out 0 | $0.00 | 1.0 min elapsed",
    )
  })
})
