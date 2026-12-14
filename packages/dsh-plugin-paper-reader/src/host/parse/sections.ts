import { SECTION_BUCKETS, type SectionBucket } from "../../shared/model"

export interface HeadingForClassification {
  readonly id: string
  readonly originalHeading: string
}

/** A heading with its optional structural level (1 = top level). */
export interface HeadingWithLevel extends HeadingForClassification {
  readonly level?: number
}

const PATTERNS: readonly (readonly [SectionBucket, RegExp])[] = [
  ["abstract", /^abstract\b|^summary$|^要約$|^概要$/iu],
  [
    "conclusion",
    /\bconclusions?\b|\bconcluding remarks\b|\bsummary and outlook\b|\bfuture directions?\b|\boutlook\b|\b(?:final|closing) (?:remarks|thoughts)\b|\bwrap(?:ping)?[- ]up\b|^結論$|^おわりに$|^まとめ$/iu,
  ],
  [
    "references",
    /^(?:references?|bibliography|works cited|literature cited|cited literature)$|^参考文献$/iu,
  ],
  ["appendix", /\bappendi(?:x|ces)\b|\bsupplement(?:ary|al)?\b|\bsupporting information\b|^付録/iu],
  [
    "related_work",
    /\brelated works?\b|\bbackground\b|\bprior works?\b|\bprevious works?\b|\bliterature review\b|\brelated research\b|^関連研究$/iu,
  ],
  ["introduction", /\bintroduction\b|^introductory\b|^motivation$|^はじめに$|^序論$/iu],
  [
    "results",
    /\bexperiments?\b|\bexperimental\b|\bresults?\b|\bevaluations?\b|\buser stud(?:y|ies)\b|\bablations?\b|\bbenchmarks?\b|\bempirical\b|\bcase stud(?:y|ies)\b|^実験|^評価/iu,
  ],
  [
    "discussion",
    /\bdiscussions?\b|\blimitations?\b|\bthreats to validity\b|\bfuture work\b|\bbroader impacts?\b|\bethic(?:s|al)\b|^考察$|^議論$/iu,
  ],
  [
    "method",
    /\bmethods?\b|\bmethodology\b|\bapproach\b|\bmodels?\b|\barchitecture\b|\bimplementation\b|\bsystem design\b|\bdesign\b|\bproposed\b|\bframework\b|\balgorithms?\b|\bformulation\b|\bpreliminar(?:y|ies)\b|\bproblem (?:setting|statement|definition)\b|\boverview\b|\btraining\b|^手法$|^提案/iu,
  ],
]

const NUMBERING = /^(?:(\d{1,2}(?:\.\d{1,2})*)|([A-Z](?:\.\d{1,2})*)|([IVX]{1,5}))[.)]?\s+/u

/** Strip a leading section number such as `5.`, `3.2`, `A.1`, or `IV.`. */
export function stripHeadingNumber(heading: string): string {
  return heading
    .trim()
    .replace(NUMBERING, "")
    .replace(/[.:]\s*$/u, "")
    .trim()
}

/** Structural level from section numbering: `3` → 1, `3.2` → 2; null when unnumbered. */
export function numberingLevel(heading: string): number | null {
  const match = NUMBERING.exec(heading.trim())
  if (match === null) return null
  const label = match[1] ?? match[2] ?? match[3] ?? ""
  return label.split(".").length
}

/** Keyword classification of one original heading; undefined when no keyword matches. */
export function classifyHeading(heading: string): SectionBucket | undefined {
  const normalized = stripHeadingNumber(heading)
  if (normalized === "") return undefined
  for (const [bucket, pattern] of PATTERNS) {
    if (pattern.test(normalized)) return bucket
  }
  return undefined
}

/** Stable sort by Ochiai bucket order, keeping source order inside each bucket. */
export function stableSectionOrder<T extends { bucket: SectionBucket; sourceOrder: number }>(
  sections: readonly T[],
): T[] {
  return [...sections].sort(
    (left, right) =>
      SECTION_BUCKETS.indexOf(left.bucket) - SECTION_BUCKETS.indexOf(right.bucket) ||
      left.sourceOrder - right.sourceOrder,
  )
}

/**
 * Assign every section a bucket. Subsections inherit their parent's bucket so
 * that "6.1 Machine Translation" under "6 Results" stays with the results.
 * Unknown top-level headings may go through `fallback` (headings only), then
 * positional rules; no section is ever discarded.
 */
export async function bucketSections(
  headings: readonly HeadingWithLevel[],
  fallback?: (
    headings: readonly HeadingForClassification[],
  ) => Promise<Readonly<Record<string, SectionBucket>>>,
): Promise<Record<string, SectionBucket>> {
  const levels: number[] = []
  let lastNumbered: { level: number; markup: number } | undefined
  for (const heading of headings) {
    const numbered = numberingLevel(heading.originalHeading)
    if (numbered !== null) {
      levels.push(numbered)
      lastNumbered = { level: numbered, markup: heading.level ?? numbered }
    } else if (
      heading.level !== undefined &&
      lastNumbered !== undefined &&
      heading.level > lastNumbered.markup &&
      classifyHeading(heading.originalHeading) === undefined
    ) {
      // An unnumbered deeper markup heading (such as an HTML paragraph title) nests.
      levels.push(lastNumbered.level + heading.level - lastNumbered.markup)
    } else {
      levels.push(1)
      lastNumbered = undefined
    }
  }
  const parentOf = headings.map((_heading, index) => {
    const level = levels[index] ?? 1
    for (let candidate = index - 1; candidate >= 0; candidate--) {
      if ((levels[candidate] ?? 1) < level) return candidate
    }
    return -1
  })
  const keyword = headings.map((heading) => classifyHeading(heading.originalHeading))
  const result: Record<string, SectionBucket> = {}
  const unknown: HeadingForClassification[] = []
  for (const [index, heading] of headings.entries()) {
    if (parentOf[index] !== -1) continue
    const bucket = keyword[index]
    if (bucket === undefined)
      unknown.push({ id: heading.id, originalHeading: heading.originalHeading })
    else result[heading.id] = bucket
  }
  if (unknown.length > 0 && fallback !== undefined) {
    try {
      const classified = await fallback(unknown)
      for (const heading of unknown) {
        const bucket = classified[heading.id]
        if (bucket !== undefined && SECTION_BUCKETS.includes(bucket)) result[heading.id] = bucket
      }
    } catch {
      // Positional fallback below retains every section when classification is unavailable.
    }
  }
  const topLevel = headings.filter((_heading, index) => parentOf[index] === -1)
  const resultsAt = topLevel.findIndex((heading) => result[heading.id] === "results")
  const referencesAt = topLevel.findIndex((heading) => result[heading.id] === "references")
  const abstractAt = topLevel.findIndex((heading) => result[heading.id] === "abstract")
  for (const [index, heading] of topLevel.entries()) {
    if (result[heading.id] !== undefined) continue
    // Front matter before the abstract (licence notes, author lines) stays at the top.
    if (abstractAt >= 0 && index < abstractAt) result[heading.id] = "abstract"
    else if (referencesAt >= 0 && index > referencesAt) result[heading.id] = "appendix"
    else if (resultsAt >= 0 && index > resultsAt) result[heading.id] = "discussion"
    else result[heading.id] = "method"
  }
  // A paper without a conclusion chapter ends with its discussion: that is its conclusion.
  if (!topLevel.some((heading) => result[heading.id] === "conclusion")) {
    const last = [...topLevel]
      .reverse()
      .find((heading) => !["references", "appendix"].includes(result[heading.id] ?? ""))
    if (last !== undefined && result[last.id] === "discussion") result[last.id] = "conclusion"
  }
  for (const [index, heading] of headings.entries()) {
    const parent = parentOf[index] ?? -1
    if (parent === -1) continue
    const parentBucket = result[headings[parent]?.id ?? ""]
    result[heading.id] = parentBucket ?? keyword[index] ?? "method"
  }
  return result
}
