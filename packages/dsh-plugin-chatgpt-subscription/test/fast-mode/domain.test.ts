import { describe, expect, it } from "vitest"
import { FAST_MODE_DOMAIN, fastModeRecordSchema } from "../../src/fast-mode/domain"

describe("the fast mode domain", () => {
  it("names its domain, table and version", () => {
    expect(FAST_MODE_DOMAIN.name).toBe("chatgpt_subscription_fast_mode")
    expect(FAST_MODE_DOMAIN.version).toBe(1)
    expect(Object.keys(FAST_MODE_DOMAIN.tables)).toEqual(["fast_mode"])
    expect(FAST_MODE_DOMAIN.invalidRecords).toBe("backup-and-skip")
  })

  it("stores a record that says whether fast mode is on", () => {
    expect(fastModeRecordSchema.parse({ enabled: true })).toEqual({ enabled: true })
    expect(fastModeRecordSchema.parse({ enabled: false })).toEqual({ enabled: false })
  })

  it("rejects a record that is not a boolean flag", () => {
    expect(fastModeRecordSchema.safeParse({ enabled: "yes" }).success).toBe(false)
    expect(fastModeRecordSchema.safeParse({}).success).toBe(false)
    expect(fastModeRecordSchema.safeParse({ enabled: true, extra: 1 }).success).toBe(false)
  })
})
