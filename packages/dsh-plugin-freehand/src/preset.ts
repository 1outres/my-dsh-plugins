import type { PresetDefinition } from "@deepseek-ai/dsh-agent-preset-registry"
import type { FreehandConfig } from "./config"

export const PRESET_ID = "freehand"

export const AGENT_ENTRY = "@1outres/dsh-plugin-freehand/agent"

export function presetDefinition(config: FreehandConfig): PresetDefinition {
  return {
    id: PRESET_ID,
    name: "Freehand",
    description:
      "One bash tool, a short prompt, and a context the model edits as a transcript.json file.",
    order: 90,
    plugins: [{ id: "agent", name: AGENT_ENTRY, config }],
  }
}
