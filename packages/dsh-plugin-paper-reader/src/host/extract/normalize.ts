export function normalizeWhitespace(value: string): string {
  return value
    .normalize("NFC")
    .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/gu, " ")
    .replace(/[\t\f\v ]+/gu, " ")
    .replace(/ *\r?\n */gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim()
}

/** Prefixes whose hyphen is part of the word (non-native, self-attention), not a line-break hyphen. */
const HYPHENATED_PREFIXES = new Set([
  "non",
  "self",
  "multi",
  "cross",
  "co",
  "pre",
  "post",
  "semi",
  "well",
  "end",
  "real",
  "high",
  "low",
  "fine",
  "one",
  "two",
  "three",
  "state",
  "long",
  "short",
  "large",
  "small",
  "open",
  "closed",
  "pair",
  "point",
  "sub",
  "inter",
  "intra",
  "anti",
  "auto",
  "bi",
  "de",
  "re",
  "over",
  "under",
  "zero",
  "few",
  "many",
  "task",
  "domain",
  "data",
  "model",
  "human",
  "user",
  "time",
  "word",
  "token",
  "sequence",
])

/** Second halves that mark a real compound (English-to-German, point-wise, task-specific). */
const HYPHENATED_SUFFIX =
  /^(?:to|of|the|and|or|in|on|for|by|based|aware|free|like|specific|level|wise|scale|art|time|term|order|shot|head|step|grained|style|driven|dependent|independent|invariant|agnostic)\b/u

/** Join soft line wraps; remove a wrap hyphen only for letter-hyphen-newline-lowercase. */
export function dehyphenateWraps(value: string): string {
  return value
    .replace(/([A-Za-z]+)-\n([a-z]+)/gu, (_match, before: string, after: string) => {
      const keep = HYPHENATED_PREFIXES.has(before.toLowerCase()) || HYPHENATED_SUFFIX.test(after)
      return keep ? `${before}-${after}` : `${before}${after}`
    })
    .replace(/(?<![.!?])\n(?=\S)/gu, " ")
}

export function cleanInline(value: string): string {
  return normalizeWhitespace(dehyphenateWraps(value))
    .replace(/\s*\n\s*/gu, " ")
    .trim()
}

export function normalizeLineKey(value: string): string {
  return cleanInline(value).toLowerCase().replace(/\s+/gu, " ")
}

export function removeRunningHeaders(
  pages: readonly (readonly string[])[],
  margin: (pageIndex: number, lineIndex: number) => "top" | "bottom" | "body",
): string[][] {
  const occurrences = new Map<string, Set<number>>()
  for (const [pageIndex, lines] of pages.entries()) {
    for (const [lineIndex, line] of lines.entries()) {
      if (margin(pageIndex, lineIndex) === "body") continue
      const key = `${margin(pageIndex, lineIndex)}:${normalizeLineKey(line)}`
      const seen = occurrences.get(key) ?? new Set<number>()
      seen.add(pageIndex)
      occurrences.set(key, seen)
    }
  }
  const threshold = Math.max(2, Math.floor(pages.length * 0.6) + 1)
  return pages.map((lines, pageIndex) =>
    lines.filter((line, lineIndex) => {
      const position = margin(pageIndex, lineIndex)
      if (position === "body" || normalizeLineKey(line) === "") return true
      return (occurrences.get(`${position}:${normalizeLineKey(line)}`)?.size ?? 0) < threshold
    }),
  )
}
