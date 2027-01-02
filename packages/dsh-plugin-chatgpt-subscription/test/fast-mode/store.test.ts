import { describe, expect, it } from "vitest"
import {
  createFastModeStore,
  type FastModeRecord,
  type FastModeTable,
} from "../../src/fast-mode/store"

interface MemoryTable extends FastModeTable {
  readonly rows: Map<string, FastModeRecord>
  readonly writes: string[]
}

function memoryTable(rows: Record<string, FastModeRecord> = {}): MemoryTable {
  const store = new Map(Object.entries(rows))
  const writes: string[] = []
  return {
    rows: store,
    writes,
    get: (sessionId) => store.get(sessionId),
    put: async (sessionId, record) => {
      writes.push(`put:${sessionId}`)
      store.set(sessionId, record)
    },
    delete: async (sessionId) => {
      writes.push(`delete:${sessionId}`)
      store.delete(sessionId)
    },
  }
}

describe("createFastModeStore", () => {
  it("reads a remembered session as enabled", () => {
    const store = createFastModeStore(memoryTable({ s1: { enabled: true } }))
    expect(store.enabled("s1")).toBe(true)
  })

  it("reads a session with no record as disabled", () => {
    const store = createFastModeStore(memoryTable())
    expect(store.enabled("s1")).toBe(false)
  })

  it("reads a record that says false as disabled", () => {
    const store = createFastModeStore(memoryTable({ s1: { enabled: false } }))
    expect(store.enabled("s1")).toBe(false)
  })

  it("saves the enabled state for its own session", async () => {
    const table = memoryTable()
    const store = createFastModeStore(table)
    await store.setEnabled("s1", true)
    await store.setEnabled("s2", true)
    expect(table.rows.get("s1")).toEqual({ enabled: true })
    expect(table.rows.get("s2")).toEqual({ enabled: true })
  })

  it("removes the record when fast mode is turned off", async () => {
    const table = memoryTable({ s1: { enabled: true } })
    const store = createFastModeStore(table)
    await store.setEnabled("s1", false)
    expect(table.rows.has("s1")).toBe(false)
    expect(store.enabled("s1")).toBe(false)
  })

  it("does not write the state it already holds", async () => {
    const enabled = memoryTable({ s1: { enabled: true } })
    await createFastModeStore(enabled).setEnabled("s1", true)
    const disabled = memoryTable()
    await createFastModeStore(disabled).setEnabled("s1", false)
    expect(enabled.writes).toEqual([])
    expect(disabled.writes).toEqual([])
  })
})
