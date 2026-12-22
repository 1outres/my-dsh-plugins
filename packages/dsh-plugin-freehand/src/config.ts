import z from "@deepseek-ai/schemastery"
import type { ModelPrice, ModelRoute } from "./core/types"
import { SETTINGS_LIMITS } from "./settings-contract"

const { bridge: BRIDGE_LIMITS, cleanup: CLEANUP_LIMITS } = SETTINGS_LIMITS

export const DEFAULT_MODELS: readonly ModelRoute[] = [
  { provider: "claude-subscription", model: "claude-opus-5-5" },
  { provider: "claude-subscription", model: "claude-opus-5-5[1m]" },
  { provider: "claude-subscription", model: "claude-fable-5-2" },
  { provider: "claude-subscription", model: "claude-fable-5-2[1m]" },
]

export const DEFAULT_CHILD_PRESET = "standard"

export const DEFAULT_PRESET_FOR_OTHER_MODELS = "standard"

const allowedModel = z.object({
  provider: z
    .string()
    .min(1)
    .required()
    .description("Provider id of a model the freehand preset allows."),
  model: z
    .string()
    .min(1)
    .required()
    .description("Model id of a model the freehand preset allows."),
})

const price = (field: string) =>
  z.number().min(0).required().description(`USD per million ${field} tokens.`)

export const BridgeConfig = z.object({
  enabled: z
    .boolean()
    .default(true)
    .volatile()
    .description("Let bash reach other tools through the freehand-tools command."),
  deny: z
    .array(z.string())
    .default(["bash", "pwsh", "run_code"])
    .volatile()
    .description(
      "Tool name patterns the bridge never offers. A * stands for any part of the name. These tools cannot work through the bridge, so they are refused.",
    ),
  maxRequestBytes: z
    .natural()
    .min(BRIDGE_LIMITS.maxRequestBytes.min)
    .default(1000000)
    .volatile()
    .description("Larger arguments JSON is refused."),
  maxTextChars: z
    .natural()
    .min(BRIDGE_LIMITS.maxTextChars.min)
    .default(400000)
    .volatile()
    .description("A longer result is saved to a file and its path is printed."),
  maxQueuePerCall: z
    .natural()
    .min(BRIDGE_LIMITS.maxQueuePerCall.min)
    .default(8)
    .volatile()
    .description("Bridged calls that may wait behind the running one in the same bash command."),
  maxConnections: z
    .natural()
    .min(BRIDGE_LIMITS.maxConnections.min)
    .default(16)
    .volatile()
    .description("Loopback connections the bridge keeps open at once. More are refused."),
  requestTimeoutMs: z
    .natural()
    .min(BRIDGE_LIMITS.requestTimeoutMs.min)
    .default(30000)
    .volatile()
    .description("Milliseconds a connection may stay idle before a request is complete."),
})

export interface BridgeOptions {
  readonly enabled: boolean
  readonly deny: readonly string[]
  readonly maxRequestBytes: number
  readonly maxTextChars: number
  readonly maxQueuePerCall: number
  readonly maxConnections: number
  readonly requestTimeoutMs: number
}

export const CleanupConfig = z.object({
  enabled: z
    .boolean()
    .default(true)
    .volatile()
    .description("Remove old files under the freehand home at startup and on a timer."),
  outputMaxAgeDays: z
    .natural()
    .min(CLEANUP_LIMITS.outputMaxAgeDays.min)
    .default(30)
    .volatile()
    .description("Output files older than this many days are removed, as Freehand's gc does."),
  maxOutputBytes: z
    .natural()
    .min(CLEANUP_LIMITS.maxOutputBytes.min)
    .default(2000000000)
    .volatile()
    .description(
      "When the output files of existing sessions use more than this, the oldest go first.",
    ),
  intervalMinutes: z
    .natural()
    .min(CLEANUP_LIMITS.intervalMinutes.min)
    .default(360)
    .volatile()
    .description("How often the cleanup runs after the startup sweep."),
})

export interface CleanupOptions {
  readonly enabled: boolean
  readonly outputMaxAgeDays: number
  readonly maxOutputBytes: number
  readonly intervalMinutes: number
}

export const Config = z.object({
  bashTimeoutSeconds: z
    .natural()
    .min(SETTINGS_LIMITS.bashTimeoutSeconds.min)
    .max(SETTINGS_LIMITS.bashTimeoutSeconds.max)
    .default(120)
    .volatile()
    .description("Seconds a bash command may run when the model gives no timeout_s."),
  toolOutputMaxChars: z
    .natural()
    .min(SETTINGS_LIMITS.toolOutputMaxChars.min)
    .default(40000)
    .volatile()
    .description("Longer bash output is cut in the middle; the full output is saved to a file."),
  outputReadMaxBytes: z
    .natural()
    .min(SETTINGS_LIMITS.outputReadMaxBytes.min)
    .default(4000000)
    .volatile()
    .description("Bytes of bash output read into memory; longer output is read from its file."),
  instructionMaxChars: z
    .natural()
    .min(SETTINGS_LIMITS.instructionMaxChars.min)
    .default(40000)
    .volatile()
    .description("Longer AGENTS.md files are cut in the first message."),
  progressUpdates: z
    .boolean()
    .default(true)
    .volatile()
    .description(
      "Add Freehand's progress section to the system prompt and remind the model when it has told the person nothing for a while.",
    ),
  prices: z
    .dict(
      z.object({
        input: price("uncached input"),
        cacheRead: price("cache read"),
        cacheWrite: price("cache write"),
        output: price("output"),
      }),
    )
    .default({})
    .volatile()
    .description(
      "Prices keyed by provider/model. They win over the built-in table. A call of a model with no price hides the cost.",
    ),
  droppedReminderSources: z
    .array(z.string())
    .default(["repeat-tool-reminder", "skill-catalog", "tool-jobs", "subagent-settled"])
    .volatile()
    .description("Source kinds of host reminders that freehand agents do not receive."),
  models: z
    .array(z.union([allowedModel]))
    .min(1)
    .default(DEFAULT_MODELS.map((entry) => ({ ...entry })))
    .volatile()
    .description(
      "Models the freehand preset allows. A model is allowed only when both provider and model match exactly.",
    ),
  childPreset: z
    .string()
    .min(1)
    .default(DEFAULT_CHILD_PRESET)
    .volatile()
    .description("Preset id a subagent child uses when the parent does not pick one."),
  presetForOtherModels: z
    .string()
    .min(1)
    .default(DEFAULT_PRESET_FOR_OTHER_MODELS)
    .volatile()
    .description(
      "Preset id a new session moves to when the person picks a model that freehand does not allow.",
    ),
  bridge: BridgeConfig.default({}).description(
    "The freehand-tools command that reaches the other tools from bash.",
  ),
  cleanup: CleanupConfig.default({}).description(
    "Removal of session folders and old outputs under the freehand home.",
  ),
})

export const AgentConfig = z.object({
  creator: z
    .boolean()
    .default(false)
    .description("Run the Creator variant: the harness purpose and the harness facts."),
  freehand: Config.default({}).description("The freehand settings of the preset."),
})

export interface AgentOptions {
  readonly creator: boolean
  readonly freehand: FreehandConfig
}

export type VolatileAgentOptions = ReturnType<typeof AgentConfig>

export interface FreehandConfig {
  readonly bashTimeoutSeconds: number
  readonly toolOutputMaxChars: number
  readonly outputReadMaxBytes: number
  readonly instructionMaxChars: number
  readonly progressUpdates: boolean
  readonly prices: Readonly<Record<string, ModelPrice>>
  readonly droppedReminderSources: readonly string[]
  readonly models: readonly ModelRoute[]
  readonly childPreset: string
  readonly presetForOtherModels: string
  readonly bridge: BridgeOptions
  readonly cleanup: CleanupOptions
}

export type VolatileFreehandConfig = ReturnType<typeof Config>

export function snapshotConfig(config: VolatileFreehandConfig): FreehandConfig {
  const { bridge, cleanup } = config
  return {
    bashTimeoutSeconds: config.bashTimeoutSeconds.get(),
    toolOutputMaxChars: config.toolOutputMaxChars.get(),
    outputReadMaxBytes: config.outputReadMaxBytes.get(),
    instructionMaxChars: config.instructionMaxChars.get(),
    progressUpdates: config.progressUpdates.get(),
    prices: config.prices.get(),
    droppedReminderSources: config.droppedReminderSources.get(),
    models: config.models.get(),
    childPreset: config.childPreset.get(),
    presetForOtherModels: config.presetForOtherModels.get(),
    bridge: {
      enabled: bridge.enabled.get(),
      deny: bridge.deny.get(),
      maxRequestBytes: bridge.maxRequestBytes.get(),
      maxTextChars: bridge.maxTextChars.get(),
      maxQueuePerCall: bridge.maxQueuePerCall.get(),
      maxConnections: bridge.maxConnections.get(),
      requestTimeoutMs: bridge.requestTimeoutMs.get(),
    },
    cleanup: {
      enabled: cleanup.enabled.get(),
      outputMaxAgeDays: cleanup.outputMaxAgeDays.get(),
      maxOutputBytes: cleanup.maxOutputBytes.get(),
      intervalMinutes: cleanup.intervalMinutes.get(),
    },
  }
}
