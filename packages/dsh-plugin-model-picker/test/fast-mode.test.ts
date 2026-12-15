import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { FastModeRow, type FastModeRowProps } from "../src/client/FastModeRow"
import {
  createFastModeStore,
  FAST_MODE_PROVIDER,
  type FastModeRemote,
  type FastModeStatus,
  fastModeModel,
  isFastModeRemote,
  loadFastModeStatus,
  settleFastModeToggle,
} from "../src/client/fast-mode"

const enabled: FastModeStatus = { supported: true, enabled: false }

function remote(): FastModeRemote {
  return {
    status: async () => ({ ok: true, value: { supported: true, enabled: false } }),
    setEnabled: async (_sessionId, next) => ({ ok: true, value: next }),
  }
}

describe("fast mode store", () => {
  it("holds the remote only while it is mounted", () => {
    const store = createFastModeStore()
    const listener = vi.fn()
    store.subscribe(listener)
    expect(store.getSnapshot()).toBeNull()

    const face = remote()
    const disconnect = store.connect(face)
    expect(store.getSnapshot()).toBe(face)

    disconnect()
    expect(store.getSnapshot()).toBeNull()
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it("keeps a newer connection when an older one disconnects", () => {
    const store = createFastModeStore()
    const first = remote()
    const second = remote()
    const disconnectFirst = store.connect(first)
    store.connect(second)
    disconnectFirst()
    expect(store.getSnapshot()).toBe(second)
  })

  it("stops listening after unsubscribe", () => {
    const store = createFastModeStore()
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)
    unsubscribe()
    store.connect(remote())()
    expect(listener).not.toHaveBeenCalled()
  })
})

describe("isFastModeRemote", () => {
  it("accepts the mounted face and rejects anything else", () => {
    expect(isFastModeRemote(remote())).toBe(true)
    expect(isFastModeRemote(undefined)).toBe(false)
    expect(isFastModeRemote(null)).toBe(false)
    expect(isFastModeRemote({})).toBe(false)
    expect(isFastModeRemote({ status: async () => ({ ok: true, value: enabled }) })).toBe(false)
  })
})

describe("fastModeModel", () => {
  it("names the model only for the Fast mode provider", () => {
    expect(fastModeModel({ provider: FAST_MODE_PROVIDER, model: "claude-opus-5-5" })).toBe(
      "claude-opus-5-5",
    )
    expect(fastModeModel({ provider: "orcarouter", model: "anthropic/claude-opus-5-5" })).toBeNull()
    expect(fastModeModel(null)).toBeNull()
  })

  it("agrees with the claude-subscription provider id", () => {
    expect(FAST_MODE_PROVIDER).toBe("claude-subscription")
  })
})

describe("loadFastModeStatus", () => {
  it("passes the status on", async () => {
    await expect(
      loadFastModeStatus(Promise.resolve({ ok: true, value: { supported: true, enabled: true } })),
    ).resolves.toEqual({ supported: true, enabled: true })
  })

  it("hides the row when the Host reports an error", async () => {
    await expect(
      loadFastModeStatus(Promise.resolve({ ok: false, error: { code: "x", message: "boom" } })),
    ).resolves.toBeNull()
  })

  it("hides the row when the request itself fails", async () => {
    await expect(loadFastModeStatus(Promise.reject(new Error("offline")))).resolves.toBeNull()
  })
})

describe("settleFastModeToggle", () => {
  it("reports the saved value", async () => {
    await expect(settleFastModeToggle(Promise.resolve({ ok: true, value: true }))).resolves.toEqual(
      {
        kind: "saved",
        enabled: true,
      },
    )
  })

  it("reports the Host's failure message", async () => {
    await expect(
      settleFastModeToggle(Promise.resolve({ ok: false, error: { code: "x", message: "boom" } })),
    ).resolves.toEqual({ kind: "failed", message: "boom" })
  })

  it("reports a transport failure", async () => {
    await expect(settleFastModeToggle(Promise.reject(new Error("offline")))).resolves.toEqual({
      kind: "failed",
      message: "offline",
    })
    await expect(settleFastModeToggle(Promise.reject("gone"))).resolves.toEqual({
      kind: "failed",
      message: "gone",
    })
  })
})

function renderRow(overrides: Partial<FastModeRowProps> = {}): string {
  const props: FastModeRowProps = {
    status: enabled,
    pending: false,
    locked: false,
    onToggle: () => {},
    t: (key) => key,
    ...overrides,
  }
  return renderToStaticMarkup(createElement(FastModeRow, props))
}

describe("fast mode row", () => {
  it("stays hidden for a model without Fast mode", () => {
    expect(renderRow({ status: { supported: false, enabled: false } })).toBe("")
  })

  it("shows the saved selection as a switch", () => {
    expect(renderRow()).toContain('role="switch" aria-checked="false"')
    const on = renderRow({ status: { supported: true, enabled: true } })
    expect(on).toContain('aria-checked="true"')
    expect(on).toContain("dsh-mp-switch-on")
    expect(on).toContain("fast.label")
    expect(on).toContain("fast.description")
  })

  it("is disabled while locked or while a change is saved", () => {
    expect(renderRow()).not.toMatch(/role="switch"[^>]*disabled=""/u)
    expect(renderRow({ locked: true })).toMatch(/role="switch"[^>]*disabled=""/u)
    expect(renderRow({ pending: true })).toMatch(/role="switch"[^>]*disabled=""/u)
  })

  it("shows a spinner while a change is saved", () => {
    expect(renderRow()).not.toContain("dsh-mp-spinner")
    expect(renderRow({ pending: true })).toContain("dsh-mp-spinner")
  })
})
