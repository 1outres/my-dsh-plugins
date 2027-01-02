import { z } from "zod"

export const KNOWN_EFFORTS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const

export type KnownEffort = (typeof KNOWN_EFFORTS)[number]

export const knownEffortSchema = z.enum(KNOWN_EFFORTS)

export const thinkingLevelMapSchema = z.strictObject({
  off: z.string().min(1).nullable().optional(),
  minimal: z.string().min(1).nullable().optional(),
  low: z.string().min(1).nullable().optional(),
  medium: z.string().min(1).nullable().optional(),
  high: z.string().min(1).nullable().optional(),
  xhigh: z.string().min(1).nullable().optional(),
  max: z.string().min(1).nullable().optional(),
})

export type StoredThinkingLevelMap = z.infer<typeof thinkingLevelMapSchema>

export const storedModelSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1).optional(),
  contextWindow: z.number().int().positive(),
  input: z.array(z.enum(["text", "image"])),
  reasoning: z.boolean(),
  thinkingLevelMap: thinkingLevelMapSchema.optional(),
  defaultEffort: knownEffortSchema.optional(),
  supportsFastMode: z.boolean().optional(),
})

export type StoredModel = z.infer<typeof storedModelSchema>

export const hiddenModelSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  reason: z.enum(["unknown-context-window", "unknown-reasoning-levels"]),
})

export const catalogSnapshotSchema = z.strictObject({
  models: z.array(storedModelSchema),
  hidden: z.array(hiddenModelSchema),
  updatedAt: z.number().int().nonnegative(),
})

export type CatalogSnapshot = z.infer<typeof catalogSnapshotSchema>
