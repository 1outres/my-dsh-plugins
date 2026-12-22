import { describe, expect, it } from "vitest"
import { PRESET_LOCALE, presetName } from "../src/client/preset-label"

const t = (key: string) => `dsh:${key}`

describe("preset label", () => {
  it("uses DSH's own words for a shipped preset that publishes no name", () => {
    expect(PRESET_LOCALE).toBe("settings.agentPreset")
    expect(presetName({ id: "standard" }, t)).toBe("dsh:presetStandardName")
    expect(presetName({ id: "chat" }, t)).toBe("dsh:presetChatName")
    expect(presetName({ id: "cordis" }, t)).toBe("dsh:presetCordisName")
  })

  it("uses the published name, or the id as DSH does", () => {
    expect(presetName({ id: "freehand", name: "Freehand" }, t)).toBe("Freehand")
    expect(presetName({ id: "standard", name: "My Standard" }, t)).toBe("My Standard")
    expect(presetName({ id: "plain" }, t)).toBe("plain")
  })
})
