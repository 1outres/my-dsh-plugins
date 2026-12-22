import { describe, expect, it } from "vitest"
import { presetChoices } from "../src/client/settings/preset-choices"

const ROSTER = [
  { id: "standard", isDefault: false },
  { id: "freehand", name: "Freehand", isDefault: true },
  { id: "freehand-creator", name: "Freehand Creator", isDefault: false },
  { id: "chat", isDefault: false },
]

const name = (preset: { readonly id: string; readonly name?: string }): string =>
  preset.name ?? `name:${preset.id}`

describe("preset choices", () => {
  it("lists every preset by display name for subagent children", () => {
    expect(presetChoices(ROSTER, "standard", "any", name)).toEqual([
      { id: "standard", label: "name:standard", offered: true },
      { id: "freehand", label: "Freehand", offered: true },
      { id: "freehand-creator", label: "Freehand Creator", offered: true },
      { id: "chat", label: "name:chat", offered: true },
    ])
  })

  it("leaves out the freehand presets as the target for other models", () => {
    expect(presetChoices(ROSTER, "chat", "notFreehand", name)).toEqual([
      { id: "standard", label: "name:standard", offered: true },
      { id: "chat", label: "name:chat", offered: true },
    ])
  })

  it("keeps a stored preset that the roster does not have", () => {
    expect(presetChoices(ROSTER, "gone", "notFreehand", name).at(-1)).toEqual({
      id: "gone",
      label: "gone",
      offered: false,
    })
  })
})
