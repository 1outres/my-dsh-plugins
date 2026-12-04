import type { Context } from "@deepseek-ai/cordis"
import type { Agent } from "@deepseek-ai/dsh-agent"
import type {} from "@deepseek-ai/dsh-attachment"
import { createUserMessage } from "@deepseek-ai/dsh-llm"
import type {} from "@deepseek-ai/dsh-sandbox-policy"
import type { Session } from "@deepseek-ai/dsh-session"
import type { ProjectionHandle } from "@deepseek-ai/dsh-session-projection"
import type {} from "@deepseek-ai/dsh-shell"
import type {} from "@deepseek-ai/dsh-shell-env"
import type {} from "@deepseek-ai/dsh-system-prompt"
import type {} from "@deepseek-ai/dsh-token-meter"
import type { ToolRunContext } from "@deepseek-ai/dsh-tools"
import type {} from "@deepseek-ai/dsh-working-directory"
import type { FreehandConfig } from "../config"
import { sessionPaths } from "../core/files"
import type { UsageState } from "../core/types"
import { AgentActivations } from "./activations"
import { type BashCallPorts, createBashTool } from "./bash-tool"
import { runCommand } from "./command"
import { gatherContextBlock } from "./context-block"
import { editBatch } from "./edit-batch"
import type { HostPorts } from "./host"
import { importImage } from "./images"
import { statusLine, usageProjection } from "./meter"
import { readCommandOutput } from "./output"
import { registerPrompt } from "./prompt"
import { CONTEXT_SOURCE } from "./sources"
import { createStepFilter } from "./steps"
import { surfaceNodes } from "./surface"
import { reconcileTranscript, type TranscriptPorts, writeTranscript } from "./transcript-sync"

export const name = "freehand-agent"

export const inject = [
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
]

interface Wiring {
  readonly ctx: Context
  readonly config: FreehandConfig
  readonly host: HostPorts
  readonly usage: ProjectionHandle<UsageState>
}

export async function wireAgentEntry(
  ctx: Context,
  config: FreehandConfig,
  host: HostPorts,
): Promise<void> {
  const usage = await ctx.sessionProjections.register(usageProjection)
  const wiring: Wiring = { ctx, config, host, usage }
  registerPrompt(ctx.systemPrompt, (agent) => pathsOf(wiring, agent.session).transcript)
  ctx.tools.restrict({ allow: [] })
  const tool = createBashTool({
    defaultTimeoutSeconds: config.bashTimeoutSeconds,
    maxChars: config.toolOutputMaxChars,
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
    ]
    return () => {
      for (const release of releases) release()
    }
  })
  ctx.on("agent/status", ({ agent, status }) => activations.status(agent, status))
  ctx.on("agent/disposed", ({ agent }) => activations.disposed(agent))
  ctx.effect(() => () => activations.releaseAll(), "freehand.agents")
  ctx.on(
    "agent/pre-step",
    createStepFilter({
      droppedSources: new Set(config.droppedReminderSources),
      contextMessage: (agent, signal) => contextMessage(wiring, agent, signal),
    }),
    { prepend: true },
  )
}

function pathsOf(wiring: Wiring, session: Pick<Session, "id">) {
  return sessionPaths(wiring.host.root, session.id)
}

function callPorts(wiring: Wiring, exec: ToolRunContext, agent: Agent): BashCallPorts {
  const { ctx, config, host, usage } = wiring
  const session = agent.session
  const paths = pathsOf(wiring, session)
  const transcript: TranscriptPorts = {
    read: host.files.read,
    write: host.files.write,
    importImage: (path) =>
      importImage(
        {
          readFile: host.files.readBytes,
          save: (input) => ctx.attachments.saveImage(input),
          isAttachmentError: (error) => ctx.attachments.isAttachmentError(error),
        },
        path,
      ),
    nodes: () => surfaceNodes(session),
    apply: (edit) => {
      const batch = editBatch(
        {
          session,
          estimate: (message) => ctx.tokenMeter.estimateMessage(message),
          newMessage: (content, source) => createUserMessage({ content, source }),
        },
        edit,
      )
      if (batch.inputs.length > 0) session.append(batch.inputs)
      for (const message of batch.deferred) exec.deferContext(message)
    },
  }
  return {
    writeTranscript: () => writeTranscript(transcript, paths.transcript),
    reconcileTranscript: (written) => reconcileTranscript(transcript, paths.transcript, written),
    run: async (args) =>
      runCommand(
        { shell: ctx.shell, clock: host.clock, signalNumber: host.signalNumber },
        {
          command: args.command,
          timeoutSeconds: args.timeoutSeconds,
          workdir: await ctx.workingDirectory.ensure(agent, exec.signal),
          signal: exec.signal,
          stdoutMaxBytes: config.outputReadMaxBytes,
          dshEnv: ctx.shellEnv.collect(exec),
          sandboxPolicy: ctx.sandboxPolicy.resolve({ session }),
        },
      ),
    readOutput: (stdout) =>
      readCommandOutput(host.files, stdout, paths.output(exec.callId), {
        maxChars: config.toolOutputMaxChars,
        readMaxBytes: config.outputReadMaxBytes,
      }),
    statusLine: () =>
      statusLine({
        usage: () => usage.stateOf(session),
        prices: config.prices,
        contextWindow: async (route) => {
          const info = await ctx.llm.resolveModelInfo(route.provider, route.model, exec.signal)
          return info.context?.contextWindow ?? null
        },
        now: host.clock.now,
      }),
  }
}

async function contextMessage(wiring: Wiring, agent: Agent, signal: AbortSignal) {
  const { ctx, config, host } = wiring
  const cwd = await ctx.workingDirectory.ensure(agent, signal)
  const block = await gatherContextBlock(
    {
      userInstructionsPath: host.userInstructionsPath,
      fileText: host.files.fileText,
      exists: host.files.exists,
      environment: host.environment,
    },
    cwd,
    config.instructionMaxChars,
  )
  return createUserMessage({
    content: [{ type: "text", text: block.trimEnd() }],
    source: { kind: CONTEXT_SOURCE, form: "instructions" },
  })
}
