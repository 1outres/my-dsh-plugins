import { connect } from "node:net"
import type { UserMessage } from "@deepseek-ai/dsh-llm"
import { createScope } from "@deepseek-ai/dsh-scope"
import type { SessionEvent } from "@deepseek-ai/dsh-session"
import type {
  PostToolDecision,
  ToolDefinition,
  ToolRestriction,
  ToolRunContext,
} from "@deepseek-ai/dsh-tools"
import { describe, expect, it } from "vitest"
import type { HostFiles, HostPorts } from "../src/agent/host"
import { inject, name, wireAgentEntry } from "../src/agent/plugin"
import type { FreehandToolRegistry } from "../src/agent/registry"
import { PROGRESS_REMINDER } from "../src/core/progress"
import { CUT_OFF_NOTE, INTERRUPT_NOTE, INTERRUPTED_RESULT } from "../src/core/replies"
import { renderTranscript } from "../src/core/transcript"
import type { SurfaceNode } from "../src/core/types"
import { freehandConfig } from "./config-fixture"
import { assistant, call, system, text, tool, user } from "./nodes"
import { event, fakeSession } from "./session-support"

type Listener = (...args: never[]) => unknown

type ListenerEntry = { listener: Listener; options?: object }

function listenerOf(
  listeners: Map<string, ListenerEntry[]>,
  event: string,
): ListenerEntry | undefined {
  const list = listeners.get(event)
  if (list === undefined || list.length === 0) return undefined
  if (list.length !== 1) throw new Error(`expected one listener for ${event}, got ${list.length}`)
  return list[0]
}

function listenersOf(
  listeners: Map<string, ListenerEntry[]>,
  event: string,
): readonly ListenerEntry[] {
  return listeners.get(event) ?? []
}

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
      list: async () => [],
      remove: async () => {},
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
  readonly nodes?: SurfaceNode[]
  readonly extraEvents?: SessionEvent[]
  readonly origin?: "subagent"
}

function setup(options: SetupOptions = {}) {
  const log: string[] = []
  const errors: string[] = []
  const infos: string[] = []
  const shellRequests: { command: string; env?: Record<string, string> }[] = []
  const store = new Map<string, string>()
  const listeners = new Map<string, ListenerEntry[]>()
  const registered: ToolDefinition[] = []
  const agentTools: ToolDefinition[] = []
  const roots: FreehandToolRegistry[] = []
  const agentContexts: string[] = []
  const restrictions: ToolRestriction[] = []
  const cleanups: (() => void)[] = []
  const nodes = options.nodes ?? [
    system(0, "prompt"),
    user(1, text("task")),
    assistant(2, call("c1", "echo hi")),
  ]
  const appended: unknown[][] = []
  const steered: UserMessage[] = []
  const session = {
    ...fakeSession(nodes, options.extraEvents ?? []),
    id: "s1",
    header: {
      id: "s1",
      ...(options.origin === undefined ? {} : { origin: options.origin }),
    },
    append: (inputs: readonly unknown[][]) => {
      appended.push(...inputs)
      return []
    },
  }
  const agent = {
    id: "s1",
    session,
    inbox: { clear: () => log.push("inbox cleared") },
    steer: (message: UserMessage) => {
      steered.push(message)
    },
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
      register: async (definition: {
        init: () => object
        apply: (state: object, event: SessionEvent) => object
      }) => ({
        stateOf: () =>
          session
            .ownEvents()
            .reduce((state, event) => definition.apply(state, event), definition.init()),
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
      setRoot: (root: FreehandToolRegistry) => {
        roots.push(root)
        return () => {}
      },
      register: (tool: ToolDefinition) => {
        registered.push(tool)
        return () => {}
      },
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
    tokenMeter: {
      estimateMessage: () => 1,
      contextPressure: () => ({ pressureTokens: 0, contextWindow: null }),
    },
    on: (event: string, listener: Listener, options?: object) => {
      const entry = { listener, ...(options === undefined ? {} : { options }) }
      const list = listeners.get(event) ?? []
      if ((options as { prepend?: boolean } | undefined)?.prepend === true) list.unshift(entry)
      else list.push(entry)
      listeners.set(event, list)
      return () => {}
    },
    effect: (execute: () => () => void) => {
      cleanups.push(execute())
      return () => {}
    },
  }
  return {
    ctx: withScope(ctx),
    appended,
    steered,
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
    roots,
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

  it("installs the freehand root and registers its bash tool", async () => {
    const setupResult = setup()
    await wireAgentEntry(
      setupResult.ctx as never,
      freehandConfig({}),
      hostOf(setupResult.store),
      null,
    )
    expect(setupResult.restrictions).toEqual([])
    expect(setupResult.roots).toHaveLength(1)
    expect(setupResult.registered.map((tool) => tool.name)).toEqual(["bash"])
    expect(setupResult.log).toContain("suppressed")
    expect(
      listenersOf(setupResult.listeners, "agent/pre-step").map((entry) => entry.options),
    ).toEqual([{ prepend: true }, { prepend: true }])
  })

  it("gives each running agent its own bash and a writable session directory", async () => {
    const { ctx, store, listeners, agentTools, agentContexts, log, cleanups, agent } = setup()
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    const status = listenerOf(listeners, "agent/status")?.listener as (payload: object) => void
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

  it("does not hide the delegation identity context from a subagent child", async () => {
    const { ctx, store, listeners, agentContexts, agent } = setup({ origin: "subagent" })
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    const status = listenerOf(listeners, "agent/status")?.listener as (payload: object) => void
    status({ agent, status: "running" })
    expect(agentContexts).toEqual([])
  })

  it("blocks a subagent child whose model is outside the policy", async () => {
    const { ctx, store, listeners, agent } = setup({ origin: "subagent" })
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    await expect(
      preStepOf(listeners)(
        {
          agent,
          signal: new AbortController().signal,
          modelSelection: { provider: "orcarouter", model: "deepseek/x" },
        },
        async () => ({ kind: "enter", messages: [] }),
      ),
    ).rejects.toMatchObject({
      name: "LlmError",
      code: "FREEHAND_MODEL_NOT_ALLOWED",
      message:
        'The freehand preset runs only with claude-subscription/claude-opus-5-5, claude-subscription/claude-opus-5-5[1m], claude-subscription/claude-fable-5-2, claude-subscription/claude-fable-5-2[1m]. This subagent uses orcarouter/deepseek/x. Start it again with one of these models, or with the "standard" preset.',
    })
  })

  it("lets a subagent child with an allowed model enter the step", async () => {
    const { ctx, store, listeners, agent } = setup({ origin: "subagent" })
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    const decision = await preStepOf(listeners)(
      {
        agent,
        signal: new AbortController().signal,
        modelSelection: { provider: "claude-subscription", model: "claude-opus-5-5" },
      },
      async () => ({ kind: "enter", messages: [] }),
    )
    expect(decision.messages).toEqual([])
  })

  it("never blocks a human session with a model outside the policy", async () => {
    const nodes = [system(0, "prompt"), user(1, text("task"))]
    const { ctx, store, listeners, agent } = setup({ nodes })
    await wireAgentEntry(ctx as never, freehandConfig({ childPreset: "fast" }), hostOf(store), null)
    const decision = await preStepOf(listeners)(
      {
        agent,
        signal: new AbortController().signal,
        modelSelection: { provider: "orcarouter", model: "deepseek/x" },
      },
      async () => ({ kind: "enter", messages: [] }),
    )
    expect(decision.messages).toEqual([])
  })

  it("gives each command its own bridge and closes it afterwards", async () => {
    const { ctx, store, agent, registered, shellRequests } = setup()
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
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
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store, options), null)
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
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store, options), null)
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

  it("shows a bridge start failure in the first message", async () => {
    const { ctx, store, agent, listeners, options, registered } = setup({ failScript: true })
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store, options), null)
    const emptyAgent = {
      ...agent,
      session: { ...agent.session, surface: { ...agent.session.surface, nodes: [] } },
    }
    const decision = await preStepOf(listeners)(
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

  it("puts the harness facts in the first message of a creator session", async () => {
    const { ctx, store, listeners, agent } = setup()
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), {
      checkout: "/opt/dsh/",
      webGuiUrl: () => "https://gui.test/",
    })
    const emptyAgent = {
      ...agent,
      session: { ...agent.session, surface: { ...agent.session.surface, nodes: [] } },
    }
    const decision = await preStepOf(listeners)(
      { agent: emptyAgent, signal: new AbortController().signal },
      async () => ({ kind: "enter" as const, messages: [] }),
    )
    const text = decision.messages[0]?.content[0]?.text ?? ""
    expect(text).toContain(
      '<harness>\nCurrent DeepSeek Harness implementation checkout: "/opt/dsh/".',
    )
    expect(text).toContain('Current DeepSeek Harness Web GUI URL: "https://gui.test/".')
    expect(text).toContain(
      "You are interacting with the user through this DeepSeek Harness Web GUI.",
    )
    expect(text).toContain("</harness>")
  })

  it("leaves the harness section out of a freehand session", async () => {
    const { ctx, store, listeners, agent } = setup()
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    const emptyAgent = {
      ...agent,
      session: { ...agent.session, surface: { ...agent.session.surface, nodes: [] } },
    }
    const decision = await preStepOf(listeners)(
      { agent: emptyAgent, signal: new AbortController().signal },
      async () => ({ kind: "enter" as const, messages: [] }),
    )
    expect(decision.messages[0]?.content[0]?.text).not.toContain("<harness>")
  })

  it("leaves the command alone when the bridge is off", async () => {
    const { ctx, store, agent, registered, shellRequests } = setup()
    await wireAgentEntry(
      ctx as never,
      freehandConfig({ bridge: { enabled: false } }),
      hostOf(store),
      null,
    )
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
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store, options), null)
    const run = () =>
      preStepOf(listeners)({ agent, signal: new AbortController().signal }, async () => ({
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
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    const status = listenerOf(listeners, "agent/status")?.listener as (payload: object) => void
    status({ agent, status: "idle" })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(store.get("/h/freehand/s1/transcript.json")).toBe(renderTranscript(nodes))
    expect(store.has("/h/freehand/s1.state.json")).toBe(true)
  })

  it("tells the model that the person interrupted the previous turn", async () => {
    const nodes = [system(0, "prompt"), user(1, text("task"))]
    const { ctx, store, listeners, agent } = setup({
      nodes,
      extraEvents: [
        event(2, "turn/start", { turn: 1 }),
        event(3, "turn/end", { turn: 1, reason: { kind: "aborted", reason: { kind: "user" } } }),
        event(4, "turn/start", { turn: 2 }),
      ],
    })
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    const run = (step: number) =>
      preStepOf(listeners)({ agent, signal: new AbortController().signal, step }, async () => ({
        kind: "enter" as const,
        messages: [],
      }))
    expect((await run(1)).messages.map((message) => message.content[0]?.text)).toEqual([
      INTERRUPT_NOTE,
    ])
    expect((await run(2)).messages).toEqual([])
  })

  it("gives an interrupted command Freehand's result text", async () => {
    const { ctx, store, listeners } = setup()
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    const post = listenerOf(listeners, "tools/post-execute")?.listener as unknown as (
      exec: unknown,
      result: unknown,
      next: () => Promise<PostToolDecision>,
    ) => Promise<PostToolDecision>
    const decision = await post(
      { name: "bash", signal: AbortSignal.abort({ kind: "user" }) },
      {
        content: [{ type: "text", text: "Error: tool call aborted" }],
        isError: true,
        error: { message: "tool call aborted", info: { name: "AbortError", code: "ABORTED" } },
      },
      async () => ({ kind: "accept" }),
    )
    expect(decision).toEqual({
      kind: "accept",
      content: [{ type: "text", text: INTERRUPTED_RESULT }],
    })
  })

  it("continues a turn that the output limit cut off", async () => {
    const nodes = [system(0, "prompt"), user(1, text("task"))]
    const { ctx, store, listeners, agent, steered } = setup({
      nodes,
      extraEvents: [
        event(2, "turn/start", { turn: 1 }),
        event(3, "assistant/message", {
          turn: 1,
          step: 1,
          message: {
            id: "a1",
            role: "assistant",
            content: [text("I started the build.")],
            source: { kind: "model", provider: "deepseek", model: "deepseek-chat" },
          },
          stream: [
            {
              type: "chunk",
              time: 2000,
              chunk: { type: "finish", reason: { kind: "max-tokens" } },
            },
          ],
        }),
      ],
    })
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    const stopping = listenerOf(listeners, "agent/turn-stopping")?.listener as (payload: {
      agent: unknown
    }) => void
    stopping({ agent })
    expect(steered).toHaveLength(1)
    expect(steered[0]?.content).toEqual([{ type: "text", text: CUT_OFF_NOTE }])
    expect(steered[0]?.source).toMatchObject({ kind: "freehand-note", form: "notice" })
  })

  it("ends a turn that was not cut off without steering", async () => {
    const nodes = [system(0, "prompt"), user(1, text("task"))]
    const { ctx, store, listeners, agent, steered } = setup({
      nodes,
      extraEvents: [event(2, "turn/start", { turn: 1 })],
    })
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    const stopping = listenerOf(listeners, "agent/turn-stopping")?.listener as (payload: {
      agent: unknown
    }) => void
    stopping({ agent })
    expect(steered).toEqual([])
  })

  it("adds Freehand's progress reminder after five silent replies", async () => {
    const nodes = [system(0, "prompt"), user(1, text("task"))]
    const silent = Array.from({ length: 5 }, (_, index) =>
      event(index + 3, "assistant/message", {
        turn: 1,
        step: index + 1,
        message: {
          id: `a${index}`,
          role: "assistant",
          content: [call(`c${index}`, "true")],
          source: { kind: "model", provider: "deepseek", model: "deepseek-chat" },
        },
        stream: [],
      }),
    )
    const { ctx, store, listeners, agent } = setup({
      nodes,
      extraEvents: [event(2, "turn/start", { turn: 1 }), ...silent],
    })
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    const decision = await preStepOf(listeners)(
      { agent, signal: new AbortController().signal, step: 6 },
      async () => ({ kind: "enter", messages: [] }),
    )
    expect(decision.messages.map((message) => message.content[0]?.text)).toEqual([
      PROGRESS_REMINDER,
    ])
  })

  it("sends no progress reminder to a subagent child", async () => {
    const nodes = [system(0, "prompt"), user(1, text("task"))]
    const silent = Array.from({ length: 5 }, (_, index) =>
      event(index + 3, "assistant/message", {
        turn: 1,
        step: index + 1,
        message: {
          id: `a${index}`,
          role: "assistant",
          content: [call(`c${index}`, "true")],
          source: { kind: "model", provider: "deepseek", model: "deepseek-chat" },
        },
        stream: [],
      }),
    )
    const { ctx, store, listeners, agent } = setup({
      nodes,
      extraEvents: [event(2, "turn/start", { turn: 1 }), ...silent],
      origin: "subagent",
    })
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    const decision = await preStepOf(listeners)(
      {
        agent,
        signal: new AbortController().signal,
        step: 6,
        modelSelection: { provider: "claude-subscription", model: "claude-opus-5-5" },
      },
      async () => ({ kind: "enter", messages: [] }),
    )
    expect(decision.messages).toEqual([])
  })

  it("runs a command for the agent and writes its transcript without the running call", async () => {
    const { ctx, store, agent, registered, nodes } = setup()
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    const tool = registered[0] as ToolDefinition
    const value = (await tool.execute({ command: "echo hi" }, {
      callId: "c1",
      agent,
      signal: new AbortController().signal,
      deferContext: () => {},
    } as unknown as ToolRunContext)) as { text: string }
    expect(store.get("/h/freehand/s1/transcript.json")).toBe(renderTranscript(nodes.slice(0, 2)))
    expect(value.text).toBe(
      "hi\n[exit 0, 0.0s]\n[harness] sandbox mode: workspace-write (commands can write in the workspace and in the folder of transcript.json).\n[harness] turn 1 | context 0 tokens | total in 0 (cached 0) out 0 | $0.00 | 0.0 min elapsed",
    )
  })
})

type PreStepDecision = {
  kind: "enter"
  messages: { content: { text: string }[] }[]
}

type PreStep = (
  payload: {
    agent: unknown
    signal: AbortSignal
    step?: number
    modelSelection?: { provider: string; model: string }
  },
  next: () => Promise<PreStepDecision>,
) => Promise<PreStepDecision>

type RequestFinish = (
  payload: {
    agent: unknown
    reason:
      | { kind: "stop" }
      | { kind: "error"; failure: { status?: number; code: string; message: string } }
    signal: AbortSignal
  },
  next: () => Promise<{ kind: "retry" } | undefined>,
) => Promise<{ kind: "retry" } | undefined>

function requestFinishOf(listeners: Map<string, ListenerEntry[]>): RequestFinish {
  return listenerOf(listeners, "agent/request-finish")?.listener as unknown as RequestFinish
}

function preStepOf(listeners: Map<string, ListenerEntry[]>): PreStep {
  const entries = listenersOf(listeners, "agent/pre-step")
  return async (payload, next) => {
    const run = (index: number): Promise<PreStepDecision> => {
      const entry = entries[index]
      if (entry === undefined) return next()
      return (entry.listener as unknown as PreStep)(payload, () => run(index + 1))
    }
    return run(0)
  }
}

async function adoptEdit(
  listeners: Map<string, ListenerEntry[]>,
  store: Map<string, string>,
  agent: unknown,
  items: unknown[],
): Promise<string[]> {
  const preStep = preStepOf(listeners)
  const run = () =>
    preStep({ agent, signal: new AbortController().signal }, async () => ({
      kind: "enter" as const,
      messages: [],
    }))
  await run()
  store.set("/h/freehand/s1/transcript.json", JSON.stringify({ items }))
  const decision = await run()
  return decision.messages.map((message) => message.content[0]?.text ?? "")
}

const SUMMARY_EDITED_NODES: SurfaceNode[] = [
  system(0, "prompt"),
  user(1, text("task")),
  assistant(2, call("c1", "echo hi")),
  tool(3, "c1", "hi"),
  user(4, text("next")),
]

function summaryItems(): unknown[] {
  const items = JSON.parse(renderTranscript(SUMMARY_EDITED_NODES)).items as { id: number }[]
  return [
    { role: "user", content: [{ type: "text", text: "summary" }] },
    items.find((item) => item.id === 4),
  ]
}

describe("a rejected edited transcript", () => {
  it("asks for a retry after it could not undo the edit and says what stayed", async () => {
    const { ctx, store, listeners, agent, appended } = setup({ nodes: SUMMARY_EDITED_NODES })
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    const notes = await adoptEdit(listeners, store, agent, summaryItems())
    expect(notes).toContain("[harness] loaded your edited transcript.json (4 -> 2 items).")
    const result = await requestFinishOf(listeners)(
      {
        agent,
        reason: {
          kind: "error",
          failure: { status: 400, code: "BAD_REQUEST", message: "invalid message order" },
        },
        signal: new AbortController().signal,
      },
      async () => undefined,
    )
    expect(result).toEqual({ kind: "retry" })
    const note = appended.at(-1) as [
      string,
      { content: { text: string }[]; source: object },
      object,
    ]
    expect(note[0]).toBe("user/message")
    expect(note[1].content[0]?.text).toBe(
      "[harness] the API rejected your edited transcript (HTTP 400); nothing could be undone: items 1-3 were replaced by one item. Only a fork from a message before the edit restores the session. Error: invalid message order",
    )
    expect(note[1].source).toMatchObject({ kind: "freehand-revert", form: "notice" })
    expect(note[2]).toEqual({ surfaceOp: "append" })
  })

  it("leaves an error alone when no edit waits for acceptance", async () => {
    const { ctx, store, listeners, agent } = setup()
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    let asked = false
    const result = await requestFinishOf(listeners)(
      {
        agent,
        reason: {
          kind: "error",
          failure: { status: 400, code: "BAD_REQUEST", message: "x" },
        },
        signal: new AbortController().signal,
      },
      async () => {
        asked = true
        return undefined
      },
    )
    expect(result).toBeUndefined()
    expect(asked).toBe(true)
  })

  it("leaves a request that finished without a failure alone", async () => {
    const { ctx, store, listeners, agent, appended } = setup({ nodes: SUMMARY_EDITED_NODES })
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    await adoptEdit(listeners, store, agent, summaryItems())
    const before = appended.length
    let asked = false
    const result = await requestFinishOf(listeners)(
      { agent, reason: { kind: "stop" }, signal: new AbortController().signal },
      async () => {
        asked = true
        return undefined
      },
    )
    expect(result).toBeUndefined()
    expect(asked).toBe(true)
    expect(appended).toHaveLength(before)
  })

  it("leaves the error alone once a request of the session was accepted", async () => {
    const { ctx, store, listeners, agent } = setup({ nodes: SUMMARY_EDITED_NODES })
    await wireAgentEntry(ctx as never, freehandConfig({}), hostOf(store), null)
    await adoptEdit(listeners, store, agent, summaryItems())
    const stream = listenerOf(listeners, "agent/assistant-stream")
      ?.listener as unknown as (payload: {
      agent: unknown
      frame: { type: string; outcome: { kind: string; eventType?: string } }
    }) => void
    stream({
      agent,
      frame: { type: "end", outcome: { kind: "committed", eventType: "assistant/message" } },
    })
    let asked = false
    await requestFinishOf(listeners)(
      {
        agent,
        reason: {
          kind: "error",
          failure: { status: 400, code: "BAD_REQUEST", message: "x" },
        },
        signal: new AbortController().signal,
      },
      async () => {
        asked = true
        return undefined
      },
    )
    expect(asked).toBe(true)
  })
})
