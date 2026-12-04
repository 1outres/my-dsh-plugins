import type { Context } from "@deepseek-ai/cordis"
import { dshHomePath } from "@deepseek-ai/dsh-home-paths"
import { nodeHost } from "../agent/host"
import { wireAgentEntry } from "../agent/plugin"
import { Config, type FreehandConfig } from "../config"

export { inject, name } from "../agent/plugin"

export { Config }

export async function apply(ctx: Context, config: FreehandConfig): Promise<void> {
  await wireAgentEntry(ctx, config, nodeHost(dshHomePath("freehand"), dshHomePath("AGENTS.md")))
}
