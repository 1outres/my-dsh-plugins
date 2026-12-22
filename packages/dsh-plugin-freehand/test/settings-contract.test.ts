import { describe, expect, it } from "vitest"
import { Config } from "../src/config"
import { SETTINGS_LIMITS, SETTINGS_NAMESPACE } from "../src/settings-contract"
import { freehandConfig } from "./config-fixture"

describe("settings contract", () => {
  it("names the settings entry after the freehand row", () => {
    expect(SETTINGS_NAMESPACE).toBe("freehand")
  })

  it("has a schema the Web settings client can check without plugin code", () => {
    expect(JSON.stringify(Config.toJSON())).not.toContain('"type":"transform"')
  })

  it("matches the limits the schema enforces", () => {
    const { bashTimeoutSeconds, outputReadMaxBytes, bridge, cleanup } = SETTINGS_LIMITS
    expect(() => freehandConfig({ bashTimeoutSeconds: bashTimeoutSeconds.min - 1 })).toThrow()
    expect(() => freehandConfig({ bashTimeoutSeconds: bashTimeoutSeconds.max + 1 })).toThrow()
    expect(freehandConfig({ bashTimeoutSeconds: bashTimeoutSeconds.max }).bashTimeoutSeconds).toBe(
      bashTimeoutSeconds.max,
    )
    expect(() => freehandConfig({ outputReadMaxBytes: outputReadMaxBytes.min - 1 })).toThrow()
    expect(() =>
      freehandConfig({ bridge: { requestTimeoutMs: bridge.requestTimeoutMs.min - 1 } }),
    ).toThrow()
    expect(
      freehandConfig({ bridge: { maxQueuePerCall: bridge.maxQueuePerCall.min } }).bridge
        .maxQueuePerCall,
    ).toBe(0)
    expect(() =>
      freehandConfig({ cleanup: { intervalMinutes: cleanup.intervalMinutes.min - 1 } }),
    ).toThrow()
  })
})
