import { describe, expect, it } from "vitest"
import { en, ja } from "../src/client/i18n"
import { factsOf, noticeText, viewOf } from "../src/client/notice-view"
import type { Translate } from "../src/client/types"

const OPUS = { provider: "claude-subscription", model: "claude-opus-5-5" }
const PRESETS = [
  { id: "standard", name: "Standard", isDefault: false },
  { id: "freehand", name: "Freehand", isDefault: true },
  { id: "plain", isDefault: false },
]

function translate(dictionary: Record<string, string>): Translate {
  return (key, params = {}) => {
    const template = dictionary[key]
    if (template === undefined) throw new Error(`missing ${key}`)
    return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]))
  }
}

describe("session facts", () => {
  const ready = { status: "ready" as const, presets: PRESETS }
  const row = { blank: true, projectionValues: { agentPreset: "freehand" } }
  const directory = { current: { ...OPUS, reasoningEffort: "high" } }

  it("reads the blank flag, the preset, the default preset and the current model", () => {
    expect(factsOf(row, ready, directory)).toEqual({
      blank: true,
      preset: "freehand",
      defaultPreset: "freehand",
      model: OPUS,
    })
  })

  it("has no facts until every part is known", () => {
    expect(factsOf(undefined, ready, directory)).toBeNull()
    expect(factsOf({ blank: true, projectionValues: {} }, ready, directory)).toBeNull()
    expect(factsOf(row, { status: "loading" }, directory)).toBeNull()
    expect(factsOf(row, { status: "ready", presets: PRESETS.slice(0, 1) }, directory)).toBeNull()
    expect(factsOf(row, ready, { current: null })).toBeNull()
  })
})

describe("notice view", () => {
  it("names the presets with the roster", () => {
    expect(viewOf({ kind: "switched", from: "freehand", to: "standard" }, PRESETS)).toEqual({
      kind: "switched",
      preset: { id: "freehand", name: "Freehand" },
      target: { id: "standard", name: "Standard" },
    })
    expect(viewOf({ kind: "warning", preset: "freehand" }, PRESETS)).toEqual({
      kind: "warning",
      preset: { id: "freehand", name: "Freehand" },
    })
  })

  it("has nothing to show for no notice", () => {
    expect(viewOf({ kind: "none" }, PRESETS)).toEqual({ kind: "none" })
  })
})

const FREEHAND = { id: "freehand", name: "Freehand" }
const STANDARD = { id: "standard" }
const labelEn = (preset: { readonly id: string; readonly name?: string }) =>
  preset.name ?? (preset.id === "standard" ? "Standard mode" : preset.id)
const labelJa = (preset: { readonly id: string; readonly name?: string }) =>
  preset.name ?? (preset.id === "standard" ? "標準モード" : preset.id)

describe("notice text", () => {
  const tEn = translate(en)
  const tJa = translate(ja)

  it("says that the session moved to another preset without naming models", () => {
    const view = { kind: "switched" as const, preset: FREEHAND, target: STANDARD }
    expect(noticeText(view, tEn, labelEn)).toBe(
      "Freehand is not recommended for this model, so this session switched to Standard mode.",
    )
    expect(noticeText(view, tJa, labelJa)).toBe(
      "Freehand はこのモデルでは推奨されないため、標準モードに切り替えました",
    )
  })

  it("warns that freehand is not recommended for this model", () => {
    const view = { kind: "warning" as const, preset: FREEHAND }
    expect(noticeText(view, tEn, labelEn)).toBe("Freehand is not recommended for this model.")
    expect(noticeText(view, tJa, labelJa)).toBe("Freehand はこのモデルでは推奨されません")
  })

  it("has no text for no notice", () => {
    expect(noticeText({ kind: "none" }, tEn, labelEn)).toBeNull()
  })

  it("keeps no strings that only named models", () => {
    for (const key of [
      "names.pair",
      "names.separator",
      "names.last",
      "notice.switchedOther",
      "notice.warningOther",
    ]) {
      expect(en[key]).toBeUndefined()
      expect(ja[key]).toBeUndefined()
    }
  })
})
