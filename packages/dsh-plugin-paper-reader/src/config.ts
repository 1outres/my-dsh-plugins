import z from "@deepseek-ai/schemastery"

export interface PaperReaderConfig {
  readonly papersDir: string
  readonly provider: { get(): string }
  readonly model: { get(): string }
  readonly defaultTimerMinutes: number
  readonly translationBatchSize: { get(): number }
  readonly translationConcurrency: number
  readonly translationTimeoutMs: number
  readonly classificationFallback: boolean
  readonly ttsUrl: { get(): string }
  readonly autoGenerateAudio: { get(): boolean }
  readonly ttsBatchSize: { get(): number }
  readonly ttsTimeoutMs: { get(): number }
  readonly readingScript: { get(): boolean }
  readonly useOcr: { get(): boolean }
  readonly ocrUrl: { get(): string }
  readonly ocrTimeoutMs: { get(): number }
  readonly consultPreset: { get(): string }
  readonly consultProvider: { get(): string }
  readonly consultModel: { get(): string }
  readonly consultReasoningEffort: { get(): string }
}

export const Config = z.object({
  papersDir: z
    .string()
    .min(1)
    .default("~/papers")
    .description("Directory for paper JSON, imported sources, and Markdown exports."),
  provider: z
    .string()
    .default("")
    .description(
      "Translation provider override. Set provider and model together, or leave both empty.",
    )
    .volatile(),
  model: z
    .string()
    .default("")
    .description(
      "Translation model override. Set provider and model together, or leave both empty.",
    )
    .volatile(),
  defaultTimerMinutes: z.natural().min(1).max(1440).default(60),
  translationBatchSize: z.natural().min(1).max(32).default(12).volatile(),
  translationConcurrency: z.natural().min(1).max(4).default(2),
  translationTimeoutMs: z.natural().min(10_000).max(600_000).default(120_000).role("ms"),
  classificationFallback: z.boolean().default(true),
  ttsUrl: z
    .string()
    .default("http://127.0.0.1:8770")
    .description("Base URL of the local paper-tts server that reads sentences aloud.")
    .volatile(),
  autoGenerateAudio: z
    .boolean()
    .default(true)
    .description("Generate the read-aloud audio automatically when a translation completes.")
    .volatile(),
  ttsBatchSize: z.natural().min(1).max(32).default(8).volatile(),
  readingScript: z
    .boolean()
    .default(true)
    .description(
      "Have the consultation model (Opus 5.5 by default) write a reading script before audio is made: numbers, units, symbols and acronyms as spoken.",
    )
    .volatile(),
  useOcr: z
    .boolean()
    .default(true)
    .description(
      "Read PDFs with the local OCR model (paper-ocr server) instead of the PDF text layer.",
    )
    .volatile(),
  ocrUrl: z
    .string()
    .default("http://127.0.0.1:8772")
    .description("Base URL of the local paper-ocr server.")
    .volatile(),
  ocrTimeoutMs: z.natural().min(60_000).max(7_200_000).default(1_800_000).role("ms").volatile(),
  consultPreset: z
    .string()
    .default("freehand")
    .description("Agent preset (harness) of the Session the panel consults about a passage.")
    .volatile(),
  consultProvider: z
    .string()
    .default("claude-subscription")
    .description("Provider of the model a new consultation Session uses.")
    .volatile(),
  consultModel: z
    .string()
    .default("claude-opus-5-5[1m]")
    .description("Model a new consultation Session uses.")
    .volatile(),
  consultReasoningEffort: z
    .string()
    .default("high")
    .description("Reasoning effort of a new consultation Session; empty for the model default.")
    .volatile(),
  ttsTimeoutMs: z.natural().min(30_000).max(3_600_000).default(900_000).role("ms").volatile(),
})
