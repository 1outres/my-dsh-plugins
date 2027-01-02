import { z } from "zod"

export const fastModeRecordSchema = z.strictObject({
  enabled: z.boolean(),
})

export const FAST_MODE_DOMAIN = {
  name: "chatgpt_subscription_fast_mode",
  version: 1,
  invalidRecords: "backup-and-skip",
  tables: { fast_mode: { valueSchema: fastModeRecordSchema } },
} as const
