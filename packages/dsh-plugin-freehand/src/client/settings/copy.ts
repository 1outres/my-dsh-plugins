import type { Translate } from "../types"
import type { Problem } from "./codecs"
import type { FieldId, SectionId, Unit } from "./fields"

export function fieldLabel(t: Translate, id: FieldId): string {
  return t(`settings.field.${id}`)
}

export function unitLabel(t: Translate, unit: Unit): string {
  return t(`settings.unit.${unit}`)
}

export function sectionTitle(t: Translate, id: SectionId): string {
  return t(`settings.section.${id}`)
}

export function problemText(t: Translate, problem: Problem): string {
  switch (problem.code) {
    case "min":
    case "max":
      return t(`settings.problem.${problem.code}`, { limit: problem.limit })
    default:
      return t(`settings.problem.${problem.code}`)
  }
}

export function controlId(id: FieldId): string {
  return `freehand-setting-${id.replace(".", "-")}`
}
