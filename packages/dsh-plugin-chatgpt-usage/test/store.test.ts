import { describe, expect, it, vi } from "vitest"
import { createUsageStore } from "../src/client/store"
import type { UsageStatus } from "../src/shared/contract"

const STATUS: UsageStatus = {
  state: "signed-out",
  codexAccount: "signed-out",
  codexEmail: null,
  chatgptEmail: null,
  accountMismatch: false,
  pendingLogin: null,
  snapshot: null,
  stale: false,
  lastLoginError: null,
  lastReadError: null,
  notice: null,
}

describe("createUsageStore", () => {
  it("starts disconnected with no status", () => {
    expect(createUsageStore().getSnapshot()).toEqual({ connected: false, status: null })
  })

  it("connects on the explicit empty state", () => {
    const store = createUsageStore()
    const seen = vi.fn()
    store.subscribe(seen)
    store.receive({ kind: "empty" })
    expect(store.getSnapshot()).toEqual({ connected: true, status: null })
    expect(seen).toHaveBeenCalledTimes(1)
  })

  it("keeps each received status", () => {
    const store = createUsageStore()
    store.receive({ kind: "status", status: STATUS })
    expect(store.getSnapshot()).toEqual({ connected: true, status: STATUS })
  })

  it("keeps a status returned by an action", () => {
    const store = createUsageStore()
    const next = { ...STATUS, state: "ready" as const }
    store.receiveStatus(next)
    expect(store.getSnapshot()).toEqual({ connected: true, status: next })
    store.receiveStatus(null)
    expect(store.getSnapshot()).toEqual({ connected: true, status: next })
  })

  it("goes back to disconnected on reset", () => {
    const store = createUsageStore()
    store.receive({ kind: "status", status: STATUS })
    store.reset()
    expect(store.getSnapshot()).toEqual({ connected: false, status: null })
  })

  it("does not publish a reset that changes nothing", () => {
    const store = createUsageStore()
    const seen = vi.fn()
    store.subscribe(seen)
    store.reset()
    expect(seen).not.toHaveBeenCalled()
  })

  it("stops notifying after unsubscribe", () => {
    const store = createUsageStore()
    const seen = vi.fn()
    const off = store.subscribe(seen)
    off()
    store.receive({ kind: "empty" })
    expect(seen).not.toHaveBeenCalled()
  })
})
