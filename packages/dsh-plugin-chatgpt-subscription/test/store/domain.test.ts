import { describe, expect, it, vi } from "vitest"
import type { Registration } from "../../src/contract"
import { createAccountStore, STATE_DOMAIN, type StateTable } from "../../src/store/domain"

const HOST_ID = "urn:uuid:11111111-1111-4111-8111-111111111111"
const REGISTRATION: Registration = {
  clientId: "oaiapp_1",
  subject: "subject-1",
  email: "user@example.com",
}

function memoryTable(initial: Record<string, unknown> = {}) {
  const rows = new Map<string, unknown>(Object.entries(initial))
  const put = vi.fn(async (key: string, value: unknown) => {
    rows.set(key, value)
  })
  const remove = vi.fn(async (key: string) => rows.delete(key))
  const table: StateTable = {
    get: (key) => rows.get(key),
    put,
    delete: remove,
  }
  return { table, rows, put, remove }
}

describe("account store", () => {
  it("creates and persists a host id once", async () => {
    const { table, rows, put } = memoryTable()
    const newHostId = vi.fn(() => HOST_ID)
    const store = createAccountStore(table, { newHostId })
    expect(await store.hostId()).toBe(HOST_ID)
    expect(await store.hostId()).toBe(HOST_ID)
    expect(newHostId).toHaveBeenCalledTimes(1)
    expect(put).toHaveBeenCalledWith("host", { id: HOST_ID })
    expect(rows.get("host")).toEqual({ id: HOST_ID })
  })

  it("shares one host id creation between concurrent callers", async () => {
    const { table } = memoryTable()
    const newHostId = vi.fn(() => HOST_ID)
    const store = createAccountStore(table, { newHostId })
    const [first, second] = await Promise.all([store.hostId(), store.hostId()])
    expect(first).toBe(HOST_ID)
    expect(second).toBe(HOST_ID)
    expect(newHostId).toHaveBeenCalledTimes(1)
  })

  it("reuses a persisted host id", async () => {
    const { table } = memoryTable({ host: { id: HOST_ID } })
    const newHostId = vi.fn(() => "urn:uuid:22222222-2222-4222-8222-222222222222")
    const store = createAccountStore(table, { newHostId })
    expect(await store.hostId()).toBe(HOST_ID)
    expect(newHostId).not.toHaveBeenCalled()
  })

  it("stores and reads the registration", async () => {
    const { table, put } = memoryTable()
    const store = createAccountStore(table)
    expect(await store.registration()).toBeUndefined()
    await store.saveRegistration(REGISTRATION)
    expect(put).toHaveBeenCalledWith("registration", REGISTRATION)
    expect(await store.registration()).toEqual(REGISTRATION)
  })

  it("stores, reads and clears the catalog", async () => {
    const { table, remove } = memoryTable()
    const store = createAccountStore(table)
    const catalog = { models: [], hidden: [], updatedAt: 123 }
    expect(await store.catalog()).toBeUndefined()
    await store.saveCatalog(catalog)
    expect(await store.catalog()).toEqual(catalog)
    await store.clearCatalog()
    expect(remove).toHaveBeenCalledWith("catalog")
    expect(await store.catalog()).toBeUndefined()
  })

  it("defaults the session to not expired", async () => {
    const { table } = memoryTable()
    const store = createAccountStore(table)
    expect(await store.session()).toEqual({ expired: false, revocationUnconfirmed: false })
    await store.setExpired(true)
    expect(await store.session()).toEqual({ expired: true, revocationUnconfirmed: false })
    await store.setExpired(false)
    expect(await store.session()).toEqual({ expired: false, revocationUnconfirmed: false })
  })

  it("keeps the revocation notice and the expired flag independent", async () => {
    const { table } = memoryTable()
    const store = createAccountStore(table)
    await store.setExpired(true)
    await store.setRevocationUnconfirmed(true)
    expect(await store.session()).toEqual({ expired: true, revocationUnconfirmed: true })
    await store.setExpired(false)
    expect(await store.session()).toEqual({ expired: false, revocationUnconfirmed: true })
    await store.setRevocationUnconfirmed(false)
    expect(await store.session()).toEqual({ expired: false, revocationUnconfirmed: false })
  })

  it("reads an older session record as having no revocation notice", async () => {
    const { table } = memoryTable({ session: { expired: true } })
    const store = createAccountStore(table)
    expect(await store.session()).toEqual({ expired: true, revocationUnconfirmed: false })
  })

  it("rejects an invalid stored record", async () => {
    const store = createAccountStore(memoryTable({ host: { id: "not-a-host-id" } }).table)
    await expect(store.hostId()).rejects.toThrow()
    const badRegistration = createAccountStore(
      memoryTable({ registration: { clientId: "oaiapp_1" } }).table,
    )
    await expect(badRegistration.registration()).rejects.toThrow()
    const badCatalog = createAccountStore(memoryTable({ catalog: { models: [] } }).table)
    await expect(badCatalog.catalog()).rejects.toThrow()
  })

  it("declares one state table with a validating schema", () => {
    expect(STATE_DOMAIN.name).toBe("chatgpt_subscription")
    expect(STATE_DOMAIN.version).toBe(1)
    const schema = STATE_DOMAIN.tables.state.valueSchema
    expect(schema.safeParse({ id: HOST_ID }).success).toBe(true)
    expect(schema.safeParse(REGISTRATION).success).toBe(true)
    expect(schema.safeParse({ expired: true }).success).toBe(true)
    expect(schema.safeParse({ expired: true, revocationUnconfirmed: true }).success).toBe(true)
    expect(schema.safeParse({ id: 3 }).success).toBe(false)
  })
})
