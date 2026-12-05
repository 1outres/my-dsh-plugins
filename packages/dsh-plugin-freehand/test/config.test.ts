import { describe, expect, it } from "vitest"
import { Config } from "../src/config"

describe("config", () => {
  it("has Freehand's defaults", () => {
    expect(Config({})).toEqual({
      bashTimeoutSeconds: 120,
      toolOutputMaxChars: 40000,
      outputReadMaxBytes: 4000000,
      instructionMaxChars: 40000,
      prices: {},
      droppedReminderSources: [
        "repeat-tool-reminder",
        "skill-catalog",
        "tool-jobs",
        "subagent-settled",
      ],
      bridge: {
        enabled: true,
        deny: ["bash", "pwsh", "run_code"],
        maxRequestBytes: 1000000,
        maxTextChars: 400000,
        maxQueuePerCall: 8,
        maxConnections: 16,
        requestTimeoutMs: 30000,
      },
    })
  })

  it("takes bridge settings, including a deny list", () => {
    const config = Config({ bridge: { deny: ["remote_*"], maxTextChars: 2048 } })
    expect(config.bridge).toEqual({
      enabled: true,
      deny: ["remote_*"],
      maxRequestBytes: 1000000,
      maxTextChars: 2048,
      maxQueuePerCall: 8,
      maxConnections: 16,
      requestTimeoutMs: 30000,
    })
    expect(Config({ bridge: { enabled: false } }).bridge.enabled).toBe(false)
  })

  it("takes a price table keyed by provider and model", () => {
    const config = Config({
      prices: {
        "deepseek/deepseek-chat": { input: 0.28, cacheRead: 0.028, cacheWrite: 0.28, output: 0.42 },
      },
    })
    expect(config.prices["deepseek/deepseek-chat"]).toEqual({
      input: 0.28,
      cacheRead: 0.028,
      cacheWrite: 0.28,
      output: 0.42,
    })
  })

  it("refuses a price with a missing field or a negative value", () => {
    expect(() => Config({ prices: { "a/b": { input: 1, cacheRead: 1, output: 1 } } })).toThrow()
    expect(() =>
      Config({ prices: { "a/b": { input: -1, cacheRead: 0, cacheWrite: 0, output: 0 } } }),
    ).toThrow()
  })

  it("keeps the default bash timeout inside the accepted range", () => {
    expect(() => Config({ bashTimeoutSeconds: 0 })).toThrow()
    expect(() => Config({ bashTimeoutSeconds: 86401 })).toThrow()
  })
})
