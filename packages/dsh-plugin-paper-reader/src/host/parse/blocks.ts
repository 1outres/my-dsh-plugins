import type { PaperBlock } from "../../shared/model"
import { splitSentences } from "./sentences"

const CAPTION = /^(?:figure|fig\.|table|tab\.|図|表)\s*[A-Z]?\d+/iu
const FENCE = /^```[^\n]*\n[\s\S]*?\n?```$/u
const TEX_COMMAND =
  /\\(?:frac|sum|int|prod|begin|end|alpha|beta|gamma|theta|lambda|sigma|mathbb|mathcal|mathbf|left|right|cdot|sqrt|log|exp)\b/u
const DISPLAY = /^(?:\\\[[\s\S]*\\\]|\$\$[\s\S]*\$\$)\s*(?:\(\d+(?:\.\d+)?\))?$/u
const RELATION = /[=≤≥<>∈→≈∝]/u
const EQUATION_NUMBER = /\(\s*\d{1,3}(?:\.\d{1,3})?[a-z]?\s*\)$/u
const CODE_SIGNALS: readonly RegExp[] = [
  /^\s*(?:def|class|function|import|from|return|for|while|if|const|let|var|public|private|#include)\b.*[:{;(]/mu,
  /[;{}]\s*$/mu,
  /\b\w+\([^)]*\)\s*[{:;]/u,
  /^\s{4,}\S/mu,
  /(?:==|!=|=>|->|\+\+|&&|\|\|)/u,
]

function proseWords(text: string): number {
  return text.match(/\b[a-z]{4,}\b/gu)?.length ?? 0
}

/** Conservative equation evidence: false equations are worse than an extra translation. */
export function isEquationText(text: string): boolean {
  const trimmed = text.trim()
  if (DISPLAY.test(trimmed)) return true
  if (proseWords(trimmed) >= 4) return false
  if (TEX_COMMAND.test(trimmed) && RELATION.test(trimmed)) return true
  return EQUATION_NUMBER.test(trimmed) && RELATION.test(trimmed)
}

/** Code needs a fence or at least two independent code signals across multiple lines. */
export function isCodeText(text: string): boolean {
  const trimmed = text.trim()
  if (FENCE.test(trimmed)) return true
  if (!trimmed.includes("\n")) return false
  return CODE_SIGNALS.filter((signal) => signal.test(trimmed)).length >= 2
}

export function isCaptionText(text: string): boolean {
  return CAPTION.test(text.trim())
}

/** Split a paragraph/caption into sentence blocks, or keep equation/code text verbatim. */
export function blocksFromText(
  text: string,
  role: "body" | "caption",
  nextId: (kind: PaperBlock["kind"]) => string,
): PaperBlock[] {
  const trimmed = text.trim()
  if (trimmed === "") return []
  if (isCodeText(trimmed)) {
    const fenced = /^```([\w+-]*)[^\n]*\n([\s\S]*?)\n?```$/u.exec(trimmed)
    return [
      {
        kind: "code",
        id: nextId("code"),
        text: fenced?.[2] ?? text.replace(/^\n+|\n+$/gu, ""),
        language: fenced?.[1] || null,
      },
    ]
  }
  if (role === "body" && isEquationText(trimmed)) {
    return [
      {
        kind: "equation",
        id: nextId("equation"),
        text: trimmed,
        format: TEX_COMMAND.test(trimmed) || DISPLAY.test(trimmed) ? "latex" : "text",
      },
    ]
  }
  const sentenceRole = role === "caption" || isCaptionText(trimmed) ? "caption" : "body"
  return splitSentences(trimmed).map((en) => ({
    kind: "sentence",
    id: nextId("sentence"),
    role: sentenceRole,
    en,
    ja: null,
  }))
}
