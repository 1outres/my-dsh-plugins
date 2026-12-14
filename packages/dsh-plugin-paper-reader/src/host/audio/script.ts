import type { GenerateOptions } from "@deepseek-ai/dsh-llm"
import type { AudioLang } from "../../shared/audio"
import type { LlmPort } from "../contract"
import { streamText, type TranslationRoute } from "../translate/llm"

/** One passage to turn into a reading script: its sentences in one language. */
export interface ScriptInput {
  readonly id: string
  readonly lang: AudioLang
  readonly parts: readonly string[]
}

export const SCRIPT_SYSTEM_PROMPT = `You prepare reading scripts for a text-to-speech voice that reads academic papers aloud.

For each passage you get its sentences, in English ("en") or Japanese ("ja"). Rewrite every sentence into exactly what a careful narrator would say, so a speech engine pronounces it correctly:
- Spell out numbers, units, symbols, percentages, ranges and versions as spoken words in the passage's language (e.g. "3.3 μs" → "3.3 microseconds" / "3.3マイクロ秒", "p99" → "p ninety-nine" / "ピーきゅうじゅうきゅう", "2×" → "two times" / "2倍", "≤" → "at most" / "以下").
- Expand abbreviations and acronyms the way they are read aloud (letters spelled out where they are spelled, words where they are said: "NIC" → "nick" only if that is how researchers say it, otherwise "N I C"; "e.g." → "for example" / "例えば").
- In Japanese, write English words, model names and acronyms in katakana or as they are read (e.g. "Transformer" → "トランスフォーマー", "BLEU" → "ブルー", "CX-7" → "シーエックスセブン").
- Read inline math briefly in words. Drop citation markers, footnote marks and URLs.
Never summarise, shorten, reorder, explain or add content. Keep the meaning and every claim. Keep one output sentence per input sentence, in the same order.

Reply with JSON only: {"passages":[{"id":"<id>","parts":["<sentence 1>", ...]}, ...]} with every input id and exactly as many parts as the input.`

export function scriptUserMessage(inputs: readonly ScriptInput[]): string {
  return JSON.stringify({ passages: inputs.map(({ id, lang, parts }) => ({ id, lang, parts })) })
}

/** Parse and validate the model's scripts: every id, same number of non-empty parts. */
export function parseScripts(
  text: string,
  inputs: readonly ScriptInput[],
): Map<string, readonly string[]> {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start < 0 || end <= start) throw new Error("The script reply had no JSON.")
  const parsed = JSON.parse(text.slice(start, end + 1)) as {
    passages?: { id?: unknown; parts?: unknown }[]
  }
  const byId = new Map<string, readonly string[]>()
  for (const entry of parsed.passages ?? []) {
    if (typeof entry.id !== "string" || !Array.isArray(entry.parts)) continue
    const parts = entry.parts.map((part) => (typeof part === "string" ? part.trim() : ""))
    byId.set(entry.id, parts)
  }
  const result = new Map<string, readonly string[]>()
  for (const input of inputs) {
    const parts = byId.get(input.id)
    if (
      parts !== undefined &&
      parts.length === input.parts.length &&
      parts.every((p) => p !== "")
    ) {
      result.set(input.id, parts)
    }
  }
  return result
}

export interface ScriptOptions {
  readonly route: TranslationRoute
  readonly timeoutMs: number
  readonly signal: AbortSignal
}

/** Ask the model for reading scripts; passages it got wrong are simply missing from the result. */
export async function writeScripts(
  llm: LlmPort,
  inputs: readonly ScriptInput[],
  options: ScriptOptions,
): Promise<Map<string, readonly string[]>> {
  const timeout = AbortSignal.timeout(options.timeoutMs)
  const request: GenerateOptions = {
    provider: options.route.provider,
    model: options.route.model,
    system: SCRIPT_SYSTEM_PROMPT,
    messages: [{ role: "user", content: [{ type: "text", text: scriptUserMessage(inputs) }] }],
    temperature: 0,
    maxTokens: 16_000,
    purpose: "paper-reader-reading-script",
    signal: AbortSignal.any([options.signal, timeout]),
  }
  return parseScripts(await streamText(llm, request, options.signal, timeout), inputs)
}
