const PROTECTORS: readonly RegExp[] = [
  /\\\[.*?\\\]|\\\(.*?\\\)|\$\$.*?\$\$|\$[^$\n]+\$/gsu,
  /`[^`\n]+`/gu,
  /https?:\/\/[^\s<>]*[^\s<>.,;:!?'"”’)\]]|mailto:[^\s<>]*[^\s<>.,;:!?)\]]|[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}/gu,
  /\[(?:\d+(?:\s*[-,;]\s*\d+)*|[^\]\n]*\b(?:19|20)\d{2}[a-z]?[^\]\n]*)\]/gu,
  /\([^()\n]*\b(?:19|20)\d{2}[a-z]?\b[^()\n]*\)/gu,
  /\b\d+(?:\.\d+)+\b/gu,
  /\.\.\.|…/gu,
  /\b(?:e\.g\.|i\.e\.|et al\.|cf\.|Figs?\.|Eqs?\.|Sec\.|Dr\.|Prof\.|M[rs]\.??|Ms\.|vs\.|No\.)/giu,
  /\b[A-Z]\.(?=\s+[A-Z])/gu,
]

export function splitSentences(text: string): string[] {
  const protectedSpans: string[] = []
  let masked = text.replace(/\s+/gu, " ").trim()
  for (const pattern of PROTECTORS) {
    masked = masked.replace(pattern, (value) => {
      const marker = `\uE000${protectedSpans.length}\uE001`
      protectedSpans.push(value)
      return marker
    })
  }
  const parts: string[] = []
  let start = 0
  for (let index = 0; index < masked.length; index++) {
    if (!".?!".includes(masked[index] ?? "")) continue
    let end = index + 1
    while (/["'”’)\]}]/u.test(masked[end] ?? "")) end++
    const following = masked.slice(end)
    if (following === "") {
      parts.push(masked.slice(start, end))
      start = end
      index = end - 1
      continue
    }
    if (!/^\s+/u.test(following)) continue
    const next = following.replace(/^\s+["'“‘([]*/u, "")[0]
    if (next === undefined || !/[A-Z0-9$\\[`\uE000]/u.test(next)) continue
    parts.push(masked.slice(start, end))
    start = end
    index = end - 1
  }
  if (start < masked.length) parts.push(masked.slice(start))
  return parts.map((part) => restore(part.trim(), protectedSpans)).filter((part) => part !== "")
}

function restore(value: string, spans: readonly string[]): string {
  let result = value
  for (let pass = 0; pass < 3; pass++) {
    result = result.replace(
      /\uE000(\d+)\uE001/gu,
      (_match, index: string) => spans[Number(index)] ?? "",
    )
  }
  return result
}
