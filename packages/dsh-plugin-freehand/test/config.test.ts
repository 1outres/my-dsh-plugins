import { describe, expect, it } from "vitest"
import { AgentConfig, Config, snapshotConfig } from "../src/config"
import { freehandConfig } from "./config-fixture"

describe("agent config", () => {
  it("adds the creator flag to the freehand settings", () => {
    const config = AgentConfig({})
    expect(config.creator).toBe(false)
    expect(snapshotConfig(config.freehand)).toEqual(freehandConfig({}))
  })

  it("takes the creator flag from the preset row", () => {
    expect(AgentConfig({ creator: true }).creator).toBe(true)
  })
})

describe("config", () => {
  it("lets the settings service change every field without a reload", () => {
    const config = Config({ bridge: { enabled: false } })
    expect(config.bashTimeoutSeconds.get()).toBe(120)
    expect(config.models.get()).toHaveLength(4)
    expect(config.bridge.enabled.get()).toBe(false)
    expect(config.cleanup.intervalMinutes.get()).toBe(360)
  })

  it("takes a plain snapshot of the current values", () => {
    const snapshot = snapshotConfig(Config({ childPreset: "chat" }))
    expect(snapshot.childPreset).toBe("chat")
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot)
  })

  it("has Freehand's defaults", () => {
    expect(freehandConfig({})).toEqual({
      bashTimeoutSeconds: 120,
      toolOutputMaxChars: 40000,
      outputReadMaxBytes: 4000000,
      instructionMaxChars: 40000,
      progressUpdates: true,
      prices: {},
      droppedReminderSources: [
        "repeat-tool-reminder",
        "skill-catalog",
        "tool-jobs",
        "subagent-settled",
      ],
      models: [
        { provider: "claude-subscription", model: "claude-opus-5-5" },
        { provider: "claude-subscription", model: "claude-opus-5-5[1m]" },
        { provider: "claude-subscription", model: "claude-fable-5-2" },
        { provider: "claude-subscription", model: "claude-fable-5-2[1m]" },
      ],
      childPreset: "standard",
      presetForOtherModels: "standard",
      bridge: {
        enabled: true,
        deny: ["bash", "pwsh", "run_code"],
        maxRequestBytes: 1000000,
        maxTextChars: 400000,
        maxQueuePerCall: 8,
        maxConnections: 16,
        requestTimeoutMs: 30000,
      },
      cleanup: {
        enabled: true,
        outputMaxAgeDays: 30,
        maxOutputBytes: 2000000000,
        intervalMinutes: 360,
      },
    })
  })

  it("takes bridge settings, including a deny list", () => {
    const config = freehandConfig({ bridge: { deny: ["remote_*"], maxTextChars: 2048 } })
    expect(config.bridge).toEqual({
      enabled: true,
      deny: ["remote_*"],
      maxRequestBytes: 1000000,
      maxTextChars: 2048,
      maxQueuePerCall: 8,
      maxConnections: 16,
      requestTimeoutMs: 30000,
    })
    expect(freehandConfig({ bridge: { enabled: false } }).bridge.enabled).toBe(false)
  })

  it("takes a price table keyed by provider and model", () => {
    const config = freehandConfig({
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
    expect(() =>
      freehandConfig({ prices: { "a/b": { input: 1, cacheRead: 1, output: 1 } } }),
    ).toThrow()
    expect(() =>
      freehandConfig({ prices: { "a/b": { input: -1, cacheRead: 0, cacheWrite: 0, output: 0 } } }),
    ).toThrow()
  })

  it("takes cleanup limits", () => {
    expect(
      freehandConfig({ cleanup: { outputMaxAgeDays: 7, intervalMinutes: 60 } }).cleanup,
    ).toEqual({
      enabled: true,
      outputMaxAgeDays: 7,
      maxOutputBytes: 2000000000,
      intervalMinutes: 60,
    })
    expect(freehandConfig({ cleanup: { enabled: false } }).cleanup.enabled).toBe(false)
  })

  it("takes an allowed model list and a child preset", () => {
    const config = freehandConfig({
      models: [{ provider: "deepseek", model: "deepseek-chat" }],
      childPreset: "fast",
    })
    expect(config.models).toEqual([{ provider: "deepseek", model: "deepseek-chat" }])
    expect(config.childPreset).toBe("fast")
  })

  it("takes the preset a person session moves to for other models", () => {
    expect(freehandConfig({ presetForOtherModels: "chat" }).presetForOtherModels).toBe("chat")
    expect(() => freehandConfig({ presetForOtherModels: "" })).toThrow()
  })

  it("refuses an empty model list and an empty model field", () => {
    expect(() => freehandConfig({ models: [] })).toThrow()
    expect(() => freehandConfig({ models: [{ provider: "", model: "deepseek-chat" }] })).toThrow()
    expect(() => freehandConfig({ models: [{ provider: "deepseek", model: "" }] })).toThrow()
    expect(() => freehandConfig({ models: [{ provider: "deepseek" }] })).toThrow()
    expect(() => freehandConfig({ childPreset: "" })).toThrow()
  })

  it("keeps the default bash timeout inside the accepted range", () => {
    expect(() => freehandConfig({ bashTimeoutSeconds: 0 })).toThrow()
    expect(() => freehandConfig({ bashTimeoutSeconds: 86401 })).toThrow()
  })
})
