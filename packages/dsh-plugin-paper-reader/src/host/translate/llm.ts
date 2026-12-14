import { BlockAssembler, type FinishReason, type GenerateOptions } from "@deepseek-ai/dsh-llm"
import type { LlmPort } from "../contract"
import { TRANSLATION_SYSTEM_PROMPT, type TranslationInput, translationUserMessage } from "./prompt"
import { parseTranslationResponse, TranslationResponseError } from "./response"

declare module "@deepseek-ai/dsh-llm" {
  interface LlmRequestPurposeMap {
    "paper-reader-translation": true
    "paper-reader-reading-script": true
    "paper-reader-classification": true
  }
}

export type AttemptFailureKind =
  /** Response JSON or id set was invalid: retry, splitting the batch when possible. */
  | "invalid"
  /** The model hit its output limit: retry with a split batch. */
  | "max-tokens"
  /** Transport/provider failure or timeout: retry the same batch. */
  | "error"
  /** No usable provider/model (missing adapter, auth): stop with translation_unavailable. */
  | "unavailable"
  /** Worker cancellation: stop silently without committing. */
  | "aborted"

export class TranslationAttemptError extends Error {
  readonly kind: AttemptFailureKind
  constructor(kind: AttemptFailureKind, message: string) {
    super(message)
    this.name = "TranslationAttemptError"
    this.kind = kind
  }
}

export interface TranslationRoute {
  readonly provider: string
  readonly model: string
}

export interface TranslateBatchOptions {
  readonly route: TranslationRoute
  readonly signal: AbortSignal
  readonly timeoutMs: number
  readonly maxTokens?: number
}

export const DEFAULT_TRANSLATION_MAX_TOKENS = 4096
const UNAVAILABLE_CODES = new Set(["NO_ADAPTER", "AUTH", "UNKNOWN_MODEL", "MODEL_NOT_FOUND"])

/** Collect text from one auxiliary model request; finish errors become TranslationAttemptError. */
export async function streamText(
  llm: LlmPort,
  options: GenerateOptions,
  cancel: AbortSignal,
  timeout: AbortSignal,
): Promise<string> {
  const assembler = new BlockAssembler()
  let finish: FinishReason | undefined
  try {
    for await (const chunk of llm.stream(options)) {
      assembler.push(chunk)
      if (chunk.type === "finish") finish = chunk.reason
    }
  } catch (error) {
    if (cancel.aborted) throw new TranslationAttemptError("aborted", "Translation was cancelled.")
    if (timeout.aborted)
      throw new TranslationAttemptError("error", "The translation request timed out.")
    const code = (error as { code?: unknown }).code
    const message = error instanceof Error ? error.message : String(error)
    throw new TranslationAttemptError(
      typeof code === "string" && UNAVAILABLE_CODES.has(code) ? "unavailable" : "error",
      message,
    )
  }
  if (cancel.aborted) throw new TranslationAttemptError("aborted", "Translation was cancelled.")
  if (finish === undefined)
    throw new TranslationAttemptError("error", "The model stream ended early.")
  switch (finish.kind) {
    case "stop":
      break
    case "max-tokens":
      throw new TranslationAttemptError("max-tokens", "The model reached its output token limit.")
    case "tool-calls":
      throw new TranslationAttemptError("invalid", "The model tried to call a tool.")
    case "aborted":
      if (cancel.aborted) throw new TranslationAttemptError("aborted", "Translation was cancelled.")
      throw new TranslationAttemptError(
        "error",
        timeout.aborted ? "The translation request timed out." : finish.failure.message,
      )
    case "error":
      throw new TranslationAttemptError(
        UNAVAILABLE_CODES.has(finish.failure.code) ? "unavailable" : "error",
        `${finish.failure.code}: ${finish.failure.message}`,
      )
    default:
      throw new TranslationAttemptError("error", "The model stopped for an unknown reason.")
  }
  return assembler
    .blocks()
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("")
}

/** Translate one batch; returns Japanese keyed by sentence id after strict validation. */
export async function translateBatch(
  llm: LlmPort,
  batch: readonly TranslationInput[],
  options: TranslateBatchOptions,
): Promise<ReadonlyMap<string, string>> {
  const timeout = AbortSignal.timeout(options.timeoutMs)
  const request: GenerateOptions = {
    provider: options.route.provider,
    model: options.route.model,
    system: TRANSLATION_SYSTEM_PROMPT,
    messages: [{ role: "user", content: [{ type: "text", text: translationUserMessage(batch) }] }],
    temperature: 0,
    maxTokens: options.maxTokens ?? DEFAULT_TRANSLATION_MAX_TOKENS,
    purpose: "paper-reader-translation",
    signal: AbortSignal.any([options.signal, timeout]),
  }
  const text = await streamText(llm, request, options.signal, timeout)
  try {
    return parseTranslationResponse(
      text,
      batch.map((sentence) => sentence.id),
    )
  } catch (error) {
    if (error instanceof TranslationResponseError) {
      throw new TranslationAttemptError("invalid", error.message)
    }
    throw error
  }
}
