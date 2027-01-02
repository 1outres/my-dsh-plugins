import { beforeEach, describe, expect, it, vi } from "vitest"

const writeClipboard = vi.hoisted(() => vi.fn())

vi.mock("@deepseek-ai/dsh-client-ui-primitives/client", () => ({ writeClipboard }))

import { copyText } from "../src/client/clipboard"

describe("copyText", () => {
  beforeEach(() => {
    writeClipboard.mockReset()
  })

  it("uses the DSH clipboard helper and passes the exact text", async () => {
    writeClipboard.mockResolvedValue(true)
    await expect(copyText("ABCD-1234")).resolves.toBe(true)
    expect(writeClipboard).toHaveBeenCalledWith("ABCD-1234")
  })

  it("returns the helper's failure result", async () => {
    writeClipboard.mockResolvedValue(false)
    await expect(copyText("ABCD-1234")).resolves.toBe(false)
  })
})
