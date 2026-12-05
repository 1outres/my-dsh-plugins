import { join } from "node:path"
import type { Context } from "@deepseek-ai/cordis"
import { dshHomePath, resolveAgentsHome } from "@deepseek-ai/dsh-home-paths"
import { nodeHost } from "../agent/host"
import { wireAgentEntry } from "../agent/plugin"
import { Config, type FreehandConfig } from "../config"

export { inject, name } from "../agent/plugin"

export { Config }

export async function apply(ctx: Context, config: FreehandConfig): Promise<void> {
  const userInstructionPaths = [dshHomePath("AGENTS.md"), join(resolveAgentsHome(), "AGENTS.md")]
  await wireAgentEntry(ctx, config, nodeHost(dshHomePath("freehand"), userInstructionPaths))
}
