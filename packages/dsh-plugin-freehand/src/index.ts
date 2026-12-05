import type { Context } from "@deepseek-ai/cordis"
import type {} from "@deepseek-ai/dsh-agent-preset-registry"
import { Config, type FreehandConfig } from "./config"
import { presetDefinition } from "./preset"

export const name = "freehand"

export const inject = ["agentPresets"]

export { Config }

export function apply(ctx: Context, config: FreehandConfig): void {
  const options = { profileContext: ctx.get("profileContext") !== undefined }
  ctx.effect(() => ctx.agentPresets.register(presetDefinition(config, options)), "freehand.preset")
}
