import { describe, expect, it, vi } from "vitest"
import { createBotFastModeBackend, isBotService } from "../../src/fast-mode/bots"
import { createFastModeStore, type FastModeRecord } from "../../src/fast-mode/store"

const SESSION = "11111111-1111-4111-8111-111111111111"

function memoryStore() {
  const table = new Map<string, FastModeRecord>()
  return createFastModeStore({
    get: (sessionId) => table.get(sessionId),
    put: async (sessionId, record) => {
      table.set(sessionId, record)
    },
    delete: async (sessionId) => {
      table.delete(sessionId)
    },
  })
}

describe("the bot fast mode service guard", () => {
  it("accepts a service that can register a fast mode backend", () => {
    expect(isBotService({ registerFastModeBackend: () => () => {} })).toBe(true)
  })

  it.each([
    ["nothing", undefined],
    ["a value that is not an object", "bot"],
    ["an older service with no registration", {}],
    ["a service whose registration is not a function", { registerFastModeBackend: true }],
  ])("rejects %s", (_name, value) => {
    expect(isBotService(value)).toBe(false)
  })
})

describe("createBotFastModeBackend", () => {
  function backend(supports: (model: string) => Promise<boolean>) {
    return createBotFastModeBackend({ store: memoryStore(), supports })
  }

  it("names the claude-subscription provider", () => {
    expect(backend(async () => true).provider).toBe("claude-subscription")
  })

  it("asks the adapter whether the model supports fast mode", async () => {
    const supports = vi.fn(async () => true)
    await expect(backend(supports).supports("opus")).resolves.toBe(true)
    expect(supports).toHaveBeenCalledWith("opus")
  })

  it("passes a support failure to its caller", async () => {
    const failure = new Error("the CLI is logged out")
    await expect(backend(async () => Promise.reject(failure)).supports("opus")).rejects.toBe(
      failure,
    )
  })

  it("reads and writes the fast mode state of the session store", async () => {
    const store = memoryStore()
    const subject = createBotFastModeBackend({ store, supports: async () => true })
    expect(subject.enabled(SESSION)).toBe(false)
    await subject.setEnabled(SESSION, true)
    expect(subject.enabled(SESSION)).toBe(true)
    expect(store.enabled(SESSION)).toBe(true)
    await subject.setEnabled(SESSION, false)
    expect(subject.enabled(SESSION)).toBe(false)
    expect(store.enabled(SESSION)).toBe(false)
  })
})
