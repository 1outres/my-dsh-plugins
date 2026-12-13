import type { GenerateOptions } from "@deepseek-ai/dsh-llm"
import { SECTION_BUCKETS, type SectionBucket } from "../../shared/model"
import type { LlmPort } from "../contract"
import type { ClassificationFallback } from "../parse/document"
import { streamText, type TranslationRoute } from "./llm"
import { CLASSIFICATION_SYSTEM_PROMPT } from "./prompt"
import { parseClassificationResponse } from "./response"

/**
 * Heading-only LLM classification fallback. The request contains only
 * `{id, originalHeading}` pairs: no body text, abstract, memo, or chat.
 */
export function createHeadingClassifier(
  llm: LlmPort,
  route: () => TranslationRoute,
  timeoutMs: number,
): ClassificationFallback {
  return async (headings) => {
    if (headings.length === 0) return {}
    const selected = route()
    const cancel = new AbortController().signal
    const timeout = AbortSignal.timeout(Math.min(timeoutMs, 60_000))
    const payload = JSON.stringify(
      headings.map((heading) => ({ id: heading.id, originalHeading: heading.originalHeading })),
    )
    const request: GenerateOptions = {
      provider: selected.provider,
      model: selected.model,
      system: CLASSIFICATION_SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [{ type: "text", text: `Classify these headings.\n\n${payload}` }],
        },
      ],
      temperature: 0,
      maxTokens: 1024,
      purpose: "paper-reader-classification",
      signal: timeout,
    }
    const text = await streamText(llm, request, cancel, timeout)
    return parseClassificationResponse<SectionBucket>(
      text,
      headings.map((heading) => heading.id),
      SECTION_BUCKETS,
    )
  }
}
