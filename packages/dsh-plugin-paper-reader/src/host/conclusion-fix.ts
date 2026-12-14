import { SECTION_BUCKETS } from "../shared/model"
import type { PaperStore } from "./contract"
import { classifyHeading, numberingLevel } from "./parse/sections"

const order = new Map(SECTION_BUCKETS.map((bucket, index) => [bucket, index]))

function topNumber(heading: string): string | null {
  return numberingLevel(heading) === null ? null : (/^\s*(\w+)/u.exec(heading)?.[1] ?? null)
}

/**
 * Give papers that have no conclusion chapter one: their last chapter when it
 * reads as a conclusion ("Future Directions", "Outlook", …) or was filed as
 * discussion. Only the bucket changes; text and translations stay.
 */
export async function fixMissingConclusions(
  store: Pick<PaperStore, "list" | "update">,
): Promise<number> {
  let fixed = 0
  for (const record of store.list()) {
    if (record.sections.some((section) => section.bucket === "conclusion")) continue
    const content = record.sections.filter(
      (section) => section.bucket !== "references" && section.bucket !== "appendix",
    )
    const last = [...content].sort((a, b) => b.sourceOrder - a.sourceOrder)[0]
    if (last === undefined) continue
    const top = topNumber(last.originalHeading)
    const chapter = content.filter((section) =>
      top === null ? section.id === last.id : topNumber(section.originalHeading) === top,
    )
    const head = chapter.sort((a, b) => a.sourceOrder - b.sourceOrder)[0]
    if (head === undefined) continue
    const keyword = classifyHeading(head.originalHeading)
    if (keyword !== "conclusion" && head.bucket !== "discussion") continue
    const ids = new Set(chapter.map((section) => section.id))
    await store.update(record.summary.id, (current) => ({
      ...current,
      sections: current.sections
        .map((section) =>
          ids.has(section.id) ? { ...section, bucket: "conclusion" as const } : section,
        )
        .sort(
          (a, b) =>
            (order.get(a.bucket) ?? 0) - (order.get(b.bucket) ?? 0) ||
            a.sourceOrder - b.sourceOrder,
        ),
    }))
    fixed++
  }
  return fixed
}
