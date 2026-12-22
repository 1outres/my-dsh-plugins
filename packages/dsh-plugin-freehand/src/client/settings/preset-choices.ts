import { isFreehandPreset } from "../../core/model-notice"
import type { PresetName } from "../preset-label"
import type { PresetRow } from "../roster-source"
import type { PresetScope } from "./fields"

export interface PresetChoice {
  readonly id: string
  readonly label: string
  readonly offered: boolean
}

const IN_SCOPE: Readonly<Record<PresetScope, (preset: PresetRow) => boolean>> = {
  any: () => true,
  notFreehand: (preset) => !isFreehandPreset(preset.id),
}

export function presetChoices(
  presets: readonly PresetRow[],
  current: string,
  scope: PresetScope,
  name: PresetName,
): PresetChoice[] {
  const choices = presets
    .filter(IN_SCOPE[scope])
    .map((preset) => ({ id: preset.id, label: name(preset), offered: true }))
  return current === "" || choices.some((choice) => choice.id === current)
    ? choices
    : [...choices, { id: current, label: current, offered: false }]
}
