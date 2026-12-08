import { describe, expect, it, vi } from "vitest"
import { LoginSource, parseExport } from "../src/auth"

const oauth = (overrides: Record<string, unknown> = {}) => ({
  id: "cred_1",
  integrationID: "opencode",
  active: true,
  value: {
    type: "oauth",
    access: "st_token",
    refresh: "rt_token",
    expires: 2_000_000,
    metadata: { orgID: "org_1" },
    ...overrides,
  },
})

describe("parseExport", () => {
  it("reads the active opencode login", () => {
    const other = { integrationID: "github", active: true, value: { access: "gh" } }
    expect(parseExport(JSON.stringify([other, oauth()]))).toEqual({
      token: "st_token",
      expires: 2_000_000,
      orgId: "org_1",
    })
  })

  it("prefers the active account over an inactive one", () => {
    const inactive = { ...oauth({ access: "old" }), active: false }
    expect(parseExport(JSON.stringify([inactive, oauth()]))?.token).toBe("st_token")
  })

  it("accepts a pasted API key, which does not expire", () => {
    const key = { integrationID: "opencode", active: true, value: { type: "api", key: "sk" } }
    expect(parseExport(JSON.stringify([key]))).toEqual({
      token: "sk",
      expires: undefined,
      orgId: undefined,
    })
  })

  it("returns undefined without an opencode login", () => {
    expect(parseExport("[]")).toBeUndefined()
  })

  it("rejects output that is not a JSON list", () => {
    expect(() => parseExport("Error: not signed in")).toThrow(/did not print JSON/)
    expect(() => parseExport("{}")).toThrow(/did not print a list/)
  })
})

describe("LoginSource", () => {
  it("shares one export between concurrent reads and caches the result", async () => {
    const run = vi.fn(async () => JSON.stringify([oauth()]))
    const source = new LoginSource(
      () => "opencode",
      run,
      () => 1_000,
    )
    const [a, b] = await Promise.all([source.get(), source.get()])
    expect(a).toBe(b)
    await source.get()
    expect(run).toHaveBeenCalledTimes(1)
    expect(source.peek()?.orgId).toBe("org_1")
  })

  it("re-reads the CLI once the cache is old", async () => {
    let now = 1_000
    const run = vi.fn(async () => JSON.stringify([oauth()]))
    const source = new LoginSource(
      () => "opencode",
      run,
      () => now,
    )
    await source.get()
    now += 6 * 60_000
    await source.get()
    expect(run).toHaveBeenCalledTimes(2)
  })

  it("fails with MISSING_CREDENTIAL when nobody is signed in", async () => {
    const source = new LoginSource(
      () => "opencode",
      async () => "[]",
    )
    await expect(source.get()).rejects.toMatchObject({ code: "MISSING_CREDENTIAL" })
  })

  it("fails with MISSING_CREDENTIAL when the CLI cannot run", async () => {
    const source = new LoginSource(
      () => "/missing/opencode",
      async () => {
        throw new Error('"/missing/opencode auth export" failed (ENOENT)')
      },
    )
    await expect(source.get()).rejects.toMatchObject({ code: "MISSING_CREDENTIAL" })
  })

  it("fails with AUTH when the stored token has expired", async () => {
    const source = new LoginSource(
      () => "opencode",
      async () => JSON.stringify([oauth({ expires: 500 })]),
      () => 1_000,
    )
    await expect(source.get()).rejects.toMatchObject({ code: "AUTH" })
  })
})
