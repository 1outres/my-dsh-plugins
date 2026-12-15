import { describe, expect, it, vi } from "vitest"
import { fastModeStatus, saveFastMode } from "../../src/fast-mode/api"
import {
  FAST_MODE_PACKAGE,
  FAST_MODE_SERVICE,
  type FastModeStatus,
} from "../../src/fast-mode/contract"
import type { FastModeRecord } from "../../src/fast-mode/store"

const SESSION = "11111111-1111-4111-8111-111111111111"
const MODEL = "claude-opus-5-5"

function memoryStore(rows: Record<string, FastModeRecord> = {}) {
  const table = new Map(Object.entries(rows))
  return {
    rows: table,
    enabled: (sessionId: string) => table.get(sessionId)?.enabled === true,
    setEnabled: async (sessionId: string, enabled: boolean) => {
      if (enabled) table.set(sessionId, { enabled })
      else table.delete(sessionId)
    },
  }
}

describe("the fast mode contract", () => {
  it("names its package and service", () => {
    expect(FAST_MODE_PACKAGE).toBe("@loutres/dsh-plugin-claude-subscription")
    expect(FAST_MODE_SERVICE).toBe("claudeSubscriptionFastMode")
  })
})

describe("fastModeStatus", () => {
  it("reports what the model supports and what the session holds", async () => {
    const supports = vi.fn(async () => true)
    const store = memoryStore({ [SESSION]: { enabled: true } })
    const expected: FastModeStatus = { supported: true, enabled: true }
    await expect(fastModeStatus({ store, supports }, SESSION, MODEL)).resolves.toEqual(expected)
    expect(supports).toHaveBeenCalledWith(MODEL)
  })

  it("reports a model without support as unsupported", async () => {
    const store = memoryStore()
    await expect(
      fastModeStatus({ store, supports: async () => false }, SESSION, MODEL),
    ).resolves.toEqual({ supported: false, enabled: false })
  })

  it("passes a support failure on", async () => {
    const failure = new Error("the CLI is logged out")
    const store = memoryStore()
    await expect(
      fastModeStatus({ store, supports: async () => Promise.reject(failure) }, SESSION, MODEL),
    ).rejects.toBe(failure)
  })
})

describe("saveFastMode", () => {
  it("saves the state it is given and returns it", async () => {
    const store = memoryStore()
    const deps = { store, supports: async () => true }
    await expect(saveFastMode(deps, SESSION, true)).resolves.toBe(true)
    expect(store.rows.get(SESSION)).toEqual({ enabled: true })
    await expect(saveFastMode(deps, SESSION, false)).resolves.toBe(false)
    expect(store.rows.has(SESSION)).toBe(false)
  })
})
