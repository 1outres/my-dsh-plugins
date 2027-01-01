import { describe, expect, it } from "vitest"
import { PI_AUTH_CONTEXT, PI_CREDENTIAL_STORE } from "../../src/adapter/pi-auth"

describe("pi-ai auth stubs", () => {
  it("reads nothing and lists nothing", async () => {
    expect(await PI_CREDENTIAL_STORE.read("chatgpt-subscription")).toBeUndefined()
    expect(await PI_CREDENTIAL_STORE.list()).toEqual([])
    expect(await PI_AUTH_CONTEXT.env("OPENAI_API_KEY")).toBeUndefined()
    expect(await PI_AUTH_CONTEXT.fileExists("~/.openai")).toBe(false)
  })

  it("refuses to write or delete pi-ai credentials", async () => {
    await expect(
      PI_CREDENTIAL_STORE.modify("chatgpt-subscription", async () => undefined),
    ).rejects.toThrow(/does not store pi-ai credentials/u)
    await expect(PI_CREDENTIAL_STORE.delete("chatgpt-subscription")).rejects.toThrow(
      /does not store pi-ai credentials/u,
    )
  })
})
