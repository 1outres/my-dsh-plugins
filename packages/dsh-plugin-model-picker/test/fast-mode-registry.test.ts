import { describe, expect, it, vi } from "vitest"
import type { FastModeRemote } from "../src/client/fast-mode"
import {
  createFastModeRegistry,
  FAST_MODE_REGISTRY_SERVICE,
  fastModeRemoteFor,
} from "../src/client/fast-mode-registry"

function remote(): FastModeRemote {
  return {
    status: async () => ({ ok: true, value: { supported: true, enabled: false } }),
    setEnabled: async (_sessionId, next) => ({ ok: true, value: next }),
  }
}

describe("fast mode registry", () => {
  it("names the client service", () => {
    expect(FAST_MODE_REGISTRY_SERVICE).toBe("modelPickerFastModeRegistry")
  })

  it("starts empty", () => {
    const registry = createFastModeRegistry()
    expect(registry.getSnapshot().size).toBe(0)
  })

  it("registers a provider remote and removes it on disconnect", () => {
    const registry = createFastModeRegistry()
    const listener = vi.fn()
    registry.subscribe(listener)
    const face = remote()
    const disconnect = registry.register({ provider: "claude-subscription", remote: face })
    expect(registry.getSnapshot().get("claude-subscription")).toBe(face)
    expect(listener).toHaveBeenCalledTimes(1)
    disconnect()
    expect(registry.getSnapshot().size).toBe(0)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it("keeps a newer registration when an older one disconnects", () => {
    const registry = createFastModeRegistry()
    const first = remote()
    const second = remote()
    const disconnectFirst = registry.register({ provider: "p", remote: first })
    registry.register({ provider: "p", remote: second })
    disconnectFirst()
    expect(registry.getSnapshot().get("p")).toBe(second)
  })

  it("replaces a provider remote on a new registration", () => {
    const registry = createFastModeRegistry()
    const first = remote()
    const second = remote()
    registry.register({ provider: "p", remote: first })
    registry.register({ provider: "p", remote: second })
    expect(registry.getSnapshot().get("p")).toBe(second)
  })

  it("stops notifying after unsubscribe", () => {
    const registry = createFastModeRegistry()
    const listener = vi.fn()
    const unsubscribe = registry.subscribe(listener)
    unsubscribe()
    registry.register({ provider: "p", remote: remote() })()
    expect(listener).not.toHaveBeenCalled()
  })

  it("rejects a registration without a provider id or remote", () => {
    const registry = createFastModeRegistry()
    expect(() => registry.register({ provider: "", remote: remote() })).toThrow(/provider/u)
    expect(() =>
      registry.register({ provider: "p", remote: {} as unknown as FastModeRemote }),
    ).toThrow(/remote/u)
  })

  it("resolves the remote for the selected provider only", () => {
    const registry = createFastModeRegistry()
    const claude = remote()
    const chatgpt = remote()
    registry.register({ provider: "claude-subscription", remote: claude })
    registry.register({ provider: "chatgpt-subscription", remote: chatgpt })
    expect(fastModeRemoteFor(registry.getSnapshot(), { provider: "claude-subscription" })).toBe(
      claude,
    )
    expect(fastModeRemoteFor(registry.getSnapshot(), { provider: "chatgpt-subscription" })).toBe(
      chatgpt,
    )
    expect(fastModeRemoteFor(registry.getSnapshot(), { provider: "other" })).toBeUndefined()
    expect(fastModeRemoteFor(registry.getSnapshot(), null)).toBeUndefined()
  })
})
