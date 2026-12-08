import type { Context } from "@deepseek-ai/cordis"
import { resolveImageAttachmentAccess } from "@deepseek-ai/dsh-llm"
import { PiAiAdapter } from "@deepseek-ai/dsh-llm-pi-ai"
import { LoginSource, resolveExecutable } from "./auth"
import { Config, type Settings } from "./config"
import { createRoutes, type RouteSet } from "./routes"

export { Config }
export const name = "opencode"
export const inject = ["llm"]

/** The part of the DSH filesystem service that maps a host path into the world tools run in. */
interface ToolPathMapper {
  processPathFromHostPath(hostPath: string): string | undefined
}

export function apply(ctx: Context, config: Settings): void {
  const login = new LoginSource(() => resolveExecutable(config.executable))
  const routes: RouteSet = createRoutes({ go: config.go, zen: config.zen }, login)
  if (routes.ids.length === 0) {
    ctx.logger.info("opencode: both the Go and the Zen provider are turned off")
    return
  }

  const adapter = new PiAiAdapter({
    profiles: () => routes.profiles(),
    resolveApiKey: async () => (await login.get()).token,
    auth: routes.auth,
    prepareHeaders: (request, headers) => routes.headers(request, headers),
    resolveAttachments: () => ctx.get("attachments"),
    resolveImageAccess: (attachments, ref) =>
      resolveImageAttachmentAccess(
        attachments,
        (hostPath) =>
          (ctx.get("fs") as ToolPathMapper | undefined)?.processPathFromHostPath(hostPath),
        ref,
      ),
    onReplayDegrade: ({ provider, model, reason }) => {
      ctx.logger.warn(`opencode: sending ${provider}/${model} history as plain content (${reason})`)
    },
  })
  ctx.llm.registerAdapter(routes.ids, adapter)

  const refresh = () => {
    routes.refresh().catch((error: unknown) => {
      ctx.logger.warn(`opencode: keeping the previous model list: ${(error as Error).message}`)
    })
  }
  refresh()
  const minutes = config.refreshModelsMinutes
  if (minutes > 0) {
    const timer = setInterval(refresh, minutes * 60_000)
    timer.unref()
    ctx.effect(() => () => clearInterval(timer))
  }
}
