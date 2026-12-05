import { createHash } from "node:crypto"
import type { Context } from "@deepseek-ai/cordis"
import type { Agent } from "@deepseek-ai/dsh-agent"
import type {} from "@deepseek-ai/dsh-attachment"
import { createUserMessage, type UserMessage } from "@deepseek-ai/dsh-llm"
import type {} from "@deepseek-ai/dsh-sandbox-policy"
import { scopeOf, scopeTarget } from "@deepseek-ai/dsh-scope"
import type { Session } from "@deepseek-ai/dsh-session"
import type { ProjectionHandle } from "@deepseek-ai/dsh-session-projection"
import type {} from "@deepseek-ai/dsh-shell"
import type {} from "@deepseek-ai/dsh-shell-env"
import type {} from "@deepseek-ai/dsh-skill"
import type {} from "@deepseek-ai/dsh-system-prompt"
import type {} from "@deepseek-ai/dsh-token-meter"
import type {} from "@deepseek-ai/dsh-tool-executor-ptc"
import type { ToolRunContext } from "@deepseek-ai/dsh-tools"
import { ToolExecutionPipeline } from "@deepseek-ai/dsh-tools/pipeline"
import type {} from "@deepseek-ai/dsh-working-directory"
import type { FreehandConfig } from "../config"
import { sessionPaths } from "../core/files"
import type { ResolvedEdit, UsageState } from "../core/types"
import { AgentActivations } from "./activations"
import { type BashCallPorts, createBashTool } from "./bash-tool"
import { type BridgeCallHandle, createBridge } from "./bridge"
import { bridgeTools } from "./bridge-dispatch"
import { BridgeProvider } from "./bridge-provider"
import { runCommand } from "./command"
import { gatherContextBlock } from "./context-block"
import { editBatch } from "./edit-batch"
import type { HostPorts } from "./host"
import { imageSupport, importImage } from "./images"
import { statusLine, usageProjection } from "./meter"
import { type FailureKey, FailureNotices } from "./notices"
import { messageOf, readCommandOutput } from "./output"
import { registerPrompt, shadowAgentContexts } from "./prompt"
import { SandboxNotices } from "./sandbox"
import { SerialQueue } from "./serial"
import { CONTEXT_SOURCE, EDIT_SOURCE, NOTE_SUMMARY } from "./sources"
import { createStepFilter } from "./steps"
import { surfaceNodes } from "./surface"
import { type SyncMode, syncTranscript, type TranscriptPorts } from "./transcript-sync"
import { writtenStateStore } from "./written-state"

export const name = "freehand-agent"

const SYNC_BEFORE: FailureKey = "transcript-sync-before"
const SYNC_IDLE: FailureKey = "transcript-sync-idle"

export const inject = [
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
]

interface Wiring {
  readonly ctx: Context
  readonly config: FreehandConfig
  readonly host: HostPorts
  readonly usage: ProjectionHandle<UsageState>
  readonly syncs: SerialQueue
  readonly sandboxNotices: SandboxNotices
  readonly bridge: BridgeProvider | null
  readonly failures: FailureNotices
}

interface SyncRequest {
  readonly agent: Agent
  readonly signal: AbortSignal | undefined
  readonly mode: SyncMode
  readonly runningCallId: string | null
  deliver(messages: UserMessage[]): void
}

export async function wireAgentEntry(
  ctx: Context,
  config: FreehandConfig,
  host: HostPorts,
): Promise<void> {
  const usage = await ctx.sessionProjections.register(usageProjection)
  const scope = scopeOf(ctx)
  const reachable = bridgeTools(ctx.tools, scope, config.bridge.deny)
  const pipeline = new ToolExecutionPipeline(ctx, {
    get: (name) => reachable.resolve(name),
  })
  const failures = new FailureNotices()
  const bridge = config.bridge.enabled
    ? new BridgeProvider(
        () => startBridge(ctx, config, host, scope, pipeline),
        (level, message) =>
          level === "error"
            ? ctx.logger.error(`freehand: ${message}`)
            : ctx.logger.info(`freehand: ${message}`),
        failures,
      )
    : null
  if (bridge !== null) await bridge.get()
  const wiring: Wiring = {
    ctx,
    config,
    host,
    usage,
    syncs: new SerialQueue(),
    sandboxNotices: new SandboxNotices(),
    bridge,
    failures,
  }
  registerPrompt(ctx.systemPrompt, {
    transcriptPath: (agent) => pathsOf(wiring, agent.session).transcript,
    workingDirectory: (agent) => ctx.workingDirectory.get(agent.session),
  })
  ctx.tools.restrict({ allow: [] })
  const tool = createBashTool({
    defaultTimeoutSeconds: config.bashTimeoutSeconds,
    maxChars: config.toolOutputMaxChars,
    failures,
    portsFor: (exec, agent) => callPorts(wiring, exec, agent),
  })
  ctx.tools.register(tool)
  const activations = new AgentActivations<Agent>((agent) => {
    const releases = [
      ctx.sandboxPolicy.registerWritableRoot(
        agent.session,
        pathsOf(wiring, agent.session).directory,
      ),
      agent.ctx.tools.register(tool),
      shadowAgentContexts(agent.ctx.systemPrompt),
    ]
    return () => {
      for (const release of releases) release()
    }
  })
  ctx.on("agent/status", ({ agent, status }) => {
    activations.status(agent, status)
    if (status === "idle") void syncWhenIdle(wiring, agent)
  })
  ctx.on("agent/disposed", ({ agent }) => activations.disposed(agent))
  ctx.effect(() => () => activations.releaseAll(), "freehand.agents")
  ctx.on(
    "agent/pre-step",
    createStepFilter({
      droppedSources: new Set(config.droppedReminderSources),
      contextMessage: (agent, signal) => contextMessage(wiring, agent, signal),
      syncTranscript: (agent, signal) => syncBeforeStep(wiring, agent, signal),
    }),
    { prepend: true },
  )
}

async function startBridge(
  ctx: Context,
  config: FreehandConfig,
  host: HostPorts,
  scope: ReturnType<typeof scopeOf>,
  pipeline: ToolExecutionPipeline,
) {
  if (scope === undefined) {
    throw new Error("the plugin has no scope, so it cannot see the tools of the preset")
  }
  return await createBridge({
    root: host.root,
    own: host.own,
    tools: ctx.tools,
    scope,
    pipeline,
    config: config.bridge,
    now: host.clock.now,
    imagePath: (attachment) => ctx.attachments.imageHostPath(attachment),
    logContent: (agent, dispatch) =>
      ctx.waterfall(scopeTarget(ctx.tools, agent), "tools/ptc-dispatch-log", dispatch, () =>
        Promise.resolve(dispatch.content),
      ),
    withInitiator: (agent, operation) => ctx.agents.withInitiator(agent, operation),
    warn: (message) => ctx.logger.warn(`freehand: ${message}`),
  })
}

function pathsOf(wiring: Wiring, session: Pick<Session, "id">) {
  return sessionPaths(wiring.host.root, session.id)
}

function sync(wiring: Wiring, request: SyncRequest): Promise<string[]> {
  const session = request.agent.session
  return wiring.syncs.run(session.id, () =>
    syncTranscript(transcriptPorts(wiring, request), request.mode, request.runningCallId),
  )
}

async function syncBeforeStep(
  wiring: Wiring,
  agent: Agent,
  signal: AbortSignal,
): Promise<UserMessage[]> {
  const appended: UserMessage[] = []
  let notes: string[]
  try {
    notes = await sync(wiring, {
      agent,
      signal,
      mode: "adopt-edits",
      runningCallId: null,
      deliver: (messages) => appended.push(...messages),
    })
    wiring.failures.recovered(SYNC_BEFORE)
  } catch (error) {
    const message = messageOf(error)
    notes = wiring.failures.isNew(SYNC_BEFORE, message)
      ? [`[harness] syncing transcript.json failed: ${message}`]
      : []
  }
  return [...appended, ...notes.map(noteMessage)]
}

async function syncWhenIdle(wiring: Wiring, agent: Agent): Promise<void> {
  try {
    const notes = await sync(wiring, {
      agent,
      signal: undefined,
      mode: "keep-edits",
      runningCallId: null,
      deliver: () => {
        throw new Error("freehand: an idle sync adopts no edit")
      },
    })
    wiring.failures.recovered(SYNC_IDLE)
    for (const note of notes) wiring.ctx.logger.warn(`freehand: ${note}`)
  } catch (error) {
    const message = messageOf(error)
    if (wiring.failures.isNew(SYNC_IDLE, message)) {
      wiring.ctx.logger.warn(`freehand: transcript.json of ${agent.session.id}: ${message}`)
    }
  }
}

function noteMessage(note: string): UserMessage {
  return createUserMessage({
    content: [{ type: "text", text: note }],
    source: { kind: EDIT_SOURCE, form: "notice", summary: NOTE_SUMMARY },
  })
}

function transcriptPorts(wiring: Wiring, request: SyncRequest): TranscriptPorts {
  const { ctx, host } = wiring
  const { agent, signal } = request
  const session = agent.session
  const paths = pathsOf(wiring, session)
  const state = writtenStateStore(host.own, paths.state)
  return {
    read: () => host.own.read(paths.transcript),
    write: (text) => host.own.write(paths.transcript, text),
    hash: (text) => createHash("sha256").update(text).digest("hex"),
    loadState: state.load,
    saveState: state.save,
    importImage: (path) =>
      importImage(
        {
          readFile: host.files.readBytes,
          save: (input) => ctx.attachments.saveImage(input),
          isAttachmentError: (error) => ctx.attachments.isAttachmentError(error),
        },
        path,
      ),
    imageSupport: () =>
      imageSupport(agent.model.current(), (route) =>
        ctx.llm.resolveModelInfo(route.provider, route.model, signal),
      ),
    nodes: () => surfaceNodes(session),
    apply: (edit: ResolvedEdit) => {
      const batch = editBatch(
        {
          session,
          estimate: (message) => ctx.tokenMeter.estimateMessage(message),
          newMessage: (content, source) => createUserMessage({ content, source }),
        },
        edit,
      )
      if (batch.inputs.length > 0) session.append(batch.inputs)
      request.deliver(batch.deferred)
    },
  }
}

interface OpenBridgeCall {
  readonly env: Record<string, string>
  readonly note: string | null
  close(deadline: number): Promise<{ readonly unfinished: readonly string[] }>
}

async function openBridgeCall(
  wiring: Wiring,
  agent: Agent,
  exec: ToolRunContext,
): Promise<OpenBridgeCall> {
  const unavailable = (note: string | null): OpenBridgeCall => ({
    env: {},
    note,
    close: async () => ({ unfinished: [] }),
  })
  if (wiring.bridge === null) return unavailable(null)
  const access = await wiring.bridge.get()
  if (access.kind === "failed") {
    const note = wiring.failures.isNew("bridge-model", access.reason)
      ? `[harness] tools bridge: ${access.reason}`
      : null
    return unavailable(note)
  }
  const recovered = wiring.failures.has("bridge-model")
  wiring.failures.recovered("bridge-model")
  try {
    const handle: BridgeCallHandle = await access.bridge.open(agent, exec)
    wiring.failures.recovered("bridge-open")
    return {
      env: handle.env,
      note: recovered
        ? "[harness] tools bridge: it works now; run `freehand-tools list` to see the tools."
        : null,
      close: handle.close,
    }
  } catch (error) {
    const message = messageOf(error)
    if (wiring.failures.isNew("bridge-open", message)) {
      const note = `[harness] tools bridge: a call could not be opened: ${message}`
      wiring.ctx.logger.error(`freehand: a bridge call could not be opened: ${message}`)
      return unavailable(note)
    }
    return unavailable(null)
  }
}

function callPorts(wiring: Wiring, exec: ToolRunContext, agent: Agent): BashCallPorts {
  const { ctx, config, host, usage } = wiring
  const session = agent.session
  const paths = pathsOf(wiring, session)
  let bridgeNote: string | null = null
  let closeNote: string | null = null
  const syncAround = () =>
    sync(wiring, {
      agent,
      signal: exec.signal,
      mode: "adopt-edits",
      runningCallId: exec.callId,
      deliver: (messages) => {
        for (const message of messages) exec.deferContext(message)
      },
    })
  return {
    syncBefore: syncAround,
    syncAfter: syncAround,
    sandboxNote: () =>
      wiring.sandboxNotices.noteFor(session.id, ctx.sandboxPolicy.resolve({ session }).mode),
    run: async (args) => {
      const call = await openBridgeCall(wiring, agent, exec)
      bridgeNote = call.note
      const deadline = host.clock.now() + args.timeoutSeconds * 1000
      try {
        return await runCommand(
          { shell: ctx.shell, clock: host.clock, signalNumber: host.signalNumber },
          {
            command: args.command,
            timeoutSeconds: args.timeoutSeconds,
            workdir: await ctx.workingDirectory.ensure(agent, exec.signal),
            signal: exec.signal,
            stdoutMaxBytes: config.outputReadMaxBytes,
            dshEnv: ctx.shellEnv.collect(exec),
            sandboxPolicy: ctx.sandboxPolicy.resolve({ session }),
            env: call.env,
          },
        )
      } finally {
        const report = await call.close(deadline)
        if (report.unfinished.length > 0) {
          closeNote = `[harness] tools bridge: these calls did not stop when the command ended: ${report.unfinished.join(", ")}`
        }
      }
    },
    readOutput: async (stdout) => {
      const output = await readCommandOutput(host.own, stdout, paths.output(exec.callId), {
        maxChars: config.toolOutputMaxChars,
        readMaxBytes: config.outputReadMaxBytes,
      })
      const notes = [bridgeNote, closeNote].filter((note): note is string => note !== null)
      return notes.length === 0 ? output : { ...output, notes: [...notes, ...output.notes] }
    },
    statusLine: () =>
      statusLine({
        usage: () => usage.stateOf(session),
        prices: config.prices,
        contextWindow: () => ctx.tokenMeter.contextPressure(session).contextWindow ?? null,
        now: host.clock.now,
      }),
  }
}

async function contextMessage(wiring: Wiring, agent: Agent, signal: AbortSignal) {
  const { ctx, config, host } = wiring
  const cwd = await ctx.workingDirectory.ensure(agent, signal)
  const sandbox = ctx.sandboxPolicy.resolve({ session: agent.session }).mode
  wiring.sandboxNotices.told(agent.session.id, sandbox)
  const block = await gatherContextBlock(
    {
      userInstructionPaths: host.userInstructionPaths,
      fileText: host.files.fileText,
      exists: host.files.exists,
      isFile: host.files.isFile,
      skills: async () =>
        (await ctx.skills.list({ cwd, signal, scope: agent })).map((skill) => ({
          name: skill.name,
          description: skill.description,
          path: skill.path,
          modelInvocable: skill.invocation.modelInvocable,
        })),
      environment: host.environment,
      bridgeNote: () => {
        if (wiring.bridge === null) return null
        const started = wiring.bridge.current()
        if (started !== null) return started.note()
        const reason = wiring.bridge.failureReason()
        if (reason === null) return null
        wiring.failures.isNew("bridge-model", reason)
        return wiring.bridge.failureNote()
      },
    },
    cwd,
    sandbox,
    config.instructionMaxChars,
  )
  return createUserMessage({
    content: [{ type: "text", text: block.trimEnd() }],
    source: { kind: CONTEXT_SOURCE, form: "instructions" },
  })
}
