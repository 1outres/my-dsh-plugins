import { describe, expect, it } from "vitest"
import { createRosterSource } from "../src/client/roster-source"

const PRESETS = [
  { id: "standard", name: "Standard", isDefault: true },
  { id: "freehand", name: "Freehand", isDefault: false },
]

describe("preset roster", () => {
  it("loads the roster from the host", async () => {
    let reads = 0
    const source = createRosterSource({
      list: async () => {
        reads += 1
        return { ok: true, value: { presets: PRESETS } }
      },
    })
    expect(source.store.getSnapshot()).toEqual({ status: "loading" })
    await source.load()
    expect(source.store.getSnapshot()).toEqual({ status: "ready", presets: PRESETS })
    await source.load()
    expect(reads).toBe(2)
  })

  it("records a failed read", async () => {
    const source = createRosterSource({
      list: async () => ({ ok: false, error: { code: "x", message: "down" } }),
    })
    await source.load()
    expect(source.store.getSnapshot()).toEqual({ status: "failed", message: "down" })
  })
})
