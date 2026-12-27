import { fileURLToPath } from "node:url"
import type { Context } from "@deepseek-ai/cordis"
import type { ImageAttachmentRef } from "@deepseek-ai/dsh-attachment"
import type { LlmConfigurableProvider } from "@deepseek-ai/dsh-llm"
import { ClaudeSubscriptionAdapter } from "./adapter"
import { Config, type ParsedConfig, readSettings } from "./config"
import { type NativeDeps, PROVIDER_ID } from "./contract"
import type { FastModeApiDeps } from "./fast-mode/api"
import { createBotFastModeBackend, isBotService } from "./fast-mode/bots"
import { FAST_MODE_DOMAIN } from "./fast-mode/domain"
import { ClaudeSubscriptionFastModeService } from "./fast-mode/service"
import { createFastModeStore, type FastModeTable } from "./fast-mode/store"
import { runNative } from "./native/run"
import { discoverModels } from "./native/setup"
import { systemTimers } from "./native/timers"
import { createRelay } from "./relay/relay"
import { type ImageAccess, imageRequestTarget } from "./request/images"
import { modelInfo } from "./request/model-info"
import { prepareRequest } from "./request/prepare"
import { projectionOf } from "./request/replay"
import { runUsageReport } from "./usage/report"
import { ClaudeSubscriptionUsageService } from "./usage/service"

export { Config }
export const name = PROVIDER_ID
export const inject = ["llm", "subprocess", "storageDomain"]

const DISPLAY_NAME = "Claude Subscription"

/** The DSH loader adds `entry`. Its types are not a dependency of this package. */
interface LoadedFiber {
  entry?: { options?: { id?: unknown } }
}

function settingsNamespace(ctx: Context): string {
  const id = (ctx.fiber as LoadedFiber).entry?.options?.id
  if (typeof id !== "string" || id === "") {
    throw new Error(
      `${PROVIDER_ID}: the loader gave this plugin no entry id, so its settings row cannot be found`,
    )
  }
  return id
}

/** The part of the DSH filesystem service that maps a host path into the world tools run in. */
interface ToolPathMapper {
  processPathFromHostPath(hostPath: string): string | undefined
}

interface FastModeDomain {
  table(name: "fast_mode"): FastModeTable
  close(): Promise<void>
}

interface StorageDomainLike {
  open(spec: typeof FAST_MODE_DOMAIN): Promise<FastModeDomain>
}

interface HostServices {
  readonly storageDomain: StorageDomainLike
}

function imageAccessOf(ctx: Context, ref: ImageAttachmentRef): ImageAccess | undefined {
  const hostPath = ctx.get("attachments")?.imageHostPath(ref)
  if (hostPath === undefined) return undefined
  const mapper = ctx.get("fs") as ToolPathMapper | undefined
  const readonlyPath = mapper?.processPathFromHostPath(hostPath)
  return readonlyPath === undefined ? undefined : { readonlyPath }
}

export async function apply(ctx: Context, config: ParsedConfig): Promise<void> {
  const services = ctx as unknown as HostServices
  const entry: LlmConfigurableProvider = {
    provider: PROVIDER_ID,
    displayName: DISPLAY_NAME,
    settingsNs: settingsNamespace(ctx),
    settingsPath: [],
  }
  const directory = ctx.llm.registerConfigurableProviders([entry])
  const usage = new ClaudeSubscriptionUsageService(ctx, (signal) => runUsageReport(native, signal))
  const domain = await services.storageDomain.open(FAST_MODE_DOMAIN)
  ctx.effect(() => () => domain.close(), "claude-subscription: fast mode domain")
  const store = createFastModeStore(domain.table("fast_mode"))
  const native: NativeDeps = {
    subprocess: ctx.subprocess,
    createRelay,
    settings: () => readSettings(config),
    processEnv: () => process.env,
    timers: systemTimers,
    inertMcpPath: fileURLToPath(new URL("./inert-mcp.js", import.meta.url)),
    nodePath: process.execPath,
    recordRateLimit: (snapshot) => usage.record(snapshot),
  }
  let reported: string | undefined

  const adapter = new ClaudeSubscriptionAdapter({
    prepare: (options) =>
      prepareRequest(options, {
        attachments: () => ctx.get("attachments"),
        imageAccess: (ref) => imageAccessOf(ctx, ref),
        fastMode: (sessionId) => sessionId !== undefined && store.enabled(sessionId),
      }),
    run: runNative,
    discover: discoverModels,
    modelInfo,
    imageTarget: imageRequestTarget,
    projectionOf,
    native,
    reportDiscovery: (error) => {
      if (error === reported) return
      reported = error
      directory.replace([error === undefined ? entry : { ...entry, error }])
    },
    warn: (message) => ctx.logger.warn(message),
  })
  ctx.llm.registerAdapter([PROVIDER_ID], adapter)
  const fastModeDeps: FastModeApiDeps = {
    store,
    supports: (model) => adapter.supportsFastMode(model),
  }
  new ClaudeSubscriptionFastModeService(ctx, fastModeDeps)
  let warnedAboutOlderBot = false
  ctx.inject(["bot"], (scope) => {
    const bot = scope.get("bot")
    if (!isBotService(bot)) {
      if (!warnedAboutOlderBot) {
        warnedAboutOlderBot = true
        ctx.logger.warn(`${PROVIDER_ID}: the bot service is too old to register fast mode`)
      }
      return
    }
    scope.effect(
      () => bot.registerFastModeBackend(createBotFastModeBackend(fastModeDeps)),
      "claude-subscription: bot fast mode",
    )
  })
}
