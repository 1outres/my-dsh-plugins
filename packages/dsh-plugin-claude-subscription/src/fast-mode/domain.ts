import { z } from "zod"

export const fastModeRecordSchema = z.strictObject({
  enabled: z.boolean(),
})

export const FAST_MODE_DOMAIN = {
  name: "claude_subscription",
  version: 1,
  invalidRecords: "backup-and-skip",
  tables: { fast_mode: { valueSchema: fastModeRecordSchema } },
} as const
