import z from "@deepseek-ai/schemastery"
import { MAX_TIMEOUT_SECONDS, MIN_TIMEOUT_SECONDS } from "./core/bash-output"
import type { ModelPrice } from "./core/types"

const price = (field: string) =>
  z.number().min(0).required().description(`USD per million ${field} tokens.`)

export const Config = z.object({
  bashTimeoutSeconds: z
    .natural()
    .min(MIN_TIMEOUT_SECONDS)
    .max(MAX_TIMEOUT_SECONDS)
    .default(120)
    .description("Seconds a bash command may run when the model gives no timeout_s."),
  toolOutputMaxChars: z
    .natural()
    .min(1)
    .default(40000)
    .description("Longer bash output is cut in the middle; the full output is saved to a file."),
  outputReadMaxBytes: z
    .natural()
    .min(1024)
    .default(4000000)
    .description("Bytes of bash output read into memory; longer output is read from its file."),
  instructionMaxChars: z
    .natural()
    .min(1)
    .default(40000)
    .description("Longer AGENTS.md files are cut in the first message."),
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
    .description("Prices keyed by provider/model. A call of a model with no price hides the cost."),
  droppedReminderSources: z
    .array(z.string())
    .default(["repeat-tool-reminder"])
    .description("Source kinds of host reminders that freehand agents do not receive."),
})

export interface FreehandConfig {
  readonly bashTimeoutSeconds: number
  readonly toolOutputMaxChars: number
  readonly outputReadMaxBytes: number
  readonly instructionMaxChars: number
  readonly prices: Readonly<Record<string, ModelPrice>>
  readonly droppedReminderSources: readonly string[]
}
