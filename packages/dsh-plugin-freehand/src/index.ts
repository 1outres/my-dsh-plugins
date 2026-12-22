import type { Context } from "@deepseek-ai/cordis"
import type {} from "@deepseek-ai/cordis-plugin-loader"
import type {} from "@deepseek-ai/dsh-agent-preset-registry"
import { dshHomePath } from "@deepseek-ai/dsh-home-paths"
import { startCleanup } from "./cleanup"
import { Config, type FreehandConfig, snapshotConfig, type VolatileFreehandConfig } from "./config"
import { policyOf } from "./core/model-policy"
import { type ContextHostServices, wireContextView } from "./host/context-host"
import { FreehandContextRemote } from "./host/context-remote"
import { FreehandModelPolicyRemote } from "./host/model-policy-remote"
import { creatorPresetDefinition, presetDefinition } from "./preset"

export const name = "freehand"

export const inject = ["agentPresets"]

export { Config }

const CONTEXT_VIEW_SERVICES = ["sessionProjections", "sessionQuery", "tokenMeter"]

interface SettingsPolicyScope {
  effect(run: () => unknown, label?: string): void
  readonly settings: { configure(policy: { auto: boolean }, fiber: unknown): unknown }
}

const runtime = { name: "freehand-runtime", apply: applyRuntime }

export function apply(ctx: Context, config: VolatileFreehandConfig): void {
  ctx.inject(["settings"], (scope) => {
    const settings = scope as unknown as SettingsPolicyScope
    settings.effect(
      () => settings.settings.configure({ auto: false }, ctx.fiber),
      "freehand.settings-page",
    )
  })
  let current = snapshotConfig(config)
  let fiber = ctx.plugin(runtime, current)
  let remounting = Promise.resolve()
  ctx.on("loader/volatile-update", () => {
    const next = snapshotConfig(config)
    if (JSON.stringify(next) === JSON.stringify(current)) return
    current = next
    remounting = remounting.then(async () => {
      await fiber.dispose()
      fiber = ctx.plugin(runtime, next)
    })
  })
}

function applyRuntime(ctx: Context, config: FreehandConfig): void {
  const options = { profileContext: ctx.get("profileContext") !== undefined }
  ctx.effect(() => ctx.agentPresets.register(presetDefinition(config, options)), "freehand.preset")
  ctx.effect(
    () => ctx.agentPresets.register(creatorPresetDefinition(config, options)),
    "freehand.creator-preset",
  )
  new FreehandModelPolicyRemote(ctx, policyOf(config))
  if (config.cleanup.enabled) startCleanup(ctx, config.cleanup, dshHomePath("freehand"))
  ctx.inject(CONTEXT_VIEW_SERVICES, async (scope) => {
    await wireContextView(
      scope as unknown as ContextHostServices,
      dshHomePath("freehand"),
      (api) => new FreehandContextRemote(scope, api),
    )
  })
}
