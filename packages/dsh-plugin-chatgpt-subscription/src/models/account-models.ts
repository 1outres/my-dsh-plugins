import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all"
import { z } from "zod"
import type { HiddenModel } from "../contract"
import {
  KNOWN_EFFORTS,
  type KnownEffort,
  type StoredModel,
  type StoredThinkingLevelMap,
} from "./schema"

export interface CatalogEntry {
  readonly id: string
  readonly contextWindow: number
  readonly reasoning: boolean
  readonly thinkingLevelMap?: StoredThinkingLevelMap
}

export type CatalogLookup = (id: string) => CatalogEntry | undefined

export function openAiCatalogLookup(): CatalogLookup {
  const entries = new Map<string, CatalogEntry>()
  for (const model of getBuiltinModels("openai")) {
    entries.set(model.id, {
      id: model.id,
      contextWindow: model.contextWindow,
      reasoning: model.reasoning,
      ...(model.thinkingLevelMap === undefined ? {} : { thinkingLevelMap: model.thinkingLevelMap }),
    })
  }
  return (id) => entries.get(id)
}

const accountModelSchema = z.object({
  slug: z.string().min(1),
  display_name: z.string().min(1),
  description: z.string().nullable().optional(),
  visibility: z.string(),
  context_window: z.number().int().positive().nullable().optional(),
  input_modalities: z.array(z.string()).nullable().optional(),
  supported_reasoning_levels: z
    .array(z.object({ effort: z.string().min(1) }))
    .nullable()
    .optional(),
  default_reasoning_level: z.string().nullable().optional(),
  service_tiers: z
    .array(z.object({ id: z.string().min(1) }))
    .nullable()
    .optional(),
})

export const modelsResponseSchema = z.object({ models: z.array(accountModelSchema) })

function thinkingMapFor(efforts: readonly KnownEffort[]): StoredThinkingLevelMap {
  const map: StoredThinkingLevelMap = { off: null }
  for (const level of KNOWN_EFFORTS) {
    map[level] = efforts.includes(level) ? level : null
  }
  return map
}

function catalogEfforts(entry: CatalogEntry): KnownEffort[] {
  if (!entry.reasoning) return []
  return KNOWN_EFFORTS.filter((level) => {
    const mapped = entry.thinkingLevelMap?.[level]
    if (mapped === null) return false
    if (level === "xhigh" || level === "max") return mapped !== undefined
    return true
  })
}

function inputOf(raw: readonly string[] | null | undefined): ("text" | "image")[] {
  if (raw === null || raw === undefined) return ["text"]
  const kept: ("text" | "image")[] = []
  for (const value of raw) {
    if ((value === "text" || value === "image") && !kept.includes(value)) kept.push(value)
  }
  return kept
}

function isKnownEffort(value: string): value is KnownEffort {
  return (KNOWN_EFFORTS as readonly string[]).includes(value)
}

export interface MappedModels {
  readonly models: StoredModel[]
  readonly hidden: HiddenModel[]
}

export function mapAccountModels(
  response: unknown,
  lookup: CatalogLookup = openAiCatalogLookup(),
): MappedModels {
  const parsed = modelsResponseSchema.safeParse(response)
  if (!parsed.success) throw new Error("The ChatGPT models response is invalid")
  const models: StoredModel[] = []
  const hidden: HiddenModel[] = []
  for (const model of parsed.data.models) {
    if (model.visibility !== "list") continue
    const id = model.slug
    const name = model.display_name
    const contextWindow = model.context_window ?? lookup(id)?.contextWindow
    if (contextWindow === undefined || contextWindow <= 0) {
      hidden.push({ id, name, reason: "unknown-context-window" })
      continue
    }
    let reasoning = false
    let thinkingLevelMap: StoredThinkingLevelMap | undefined
    let efforts: KnownEffort[] = []
    if (
      model.supported_reasoning_levels !== null &&
      model.supported_reasoning_levels !== undefined
    ) {
      if (model.supported_reasoning_levels.length > 0) {
        const offered = new Set(model.supported_reasoning_levels.map((level) => level.effort))
        efforts = KNOWN_EFFORTS.filter((level) => offered.has(level))
        if (efforts.length === 0) {
          hidden.push({ id, name, reason: "unknown-reasoning-levels" })
          continue
        }
        reasoning = true
        thinkingLevelMap = thinkingMapFor(efforts)
      }
    } else {
      const entry = lookup(id)
      if (entry === undefined) {
        hidden.push({ id, name, reason: "unknown-reasoning-levels" })
        continue
      }
      if (entry.reasoning) {
        efforts = catalogEfforts(entry)
        if (efforts.length === 0) {
          hidden.push({ id, name, reason: "unknown-reasoning-levels" })
          continue
        }
        reasoning = true
        thinkingLevelMap = thinkingMapFor(efforts)
      }
    }
    const rawDefault = model.default_reasoning_level
    const defaultEffort =
      reasoning && rawDefault != null && isKnownEffort(rawDefault) && efforts.includes(rawDefault)
        ? rawDefault
        : undefined
    const description =
      model.description != null && model.description.length > 0 ? model.description : undefined
    models.push({
      id,
      name,
      ...(description === undefined ? {} : { description }),
      contextWindow,
      input: inputOf(model.input_modalities),
      reasoning,
      ...(thinkingLevelMap === undefined ? {} : { thinkingLevelMap }),
      ...(defaultEffort === undefined ? {} : { defaultEffort }),
      supportsFastMode: model.service_tiers?.some((tier) => tier.id === "priority") ?? false,
    })
  }
  return { models, hidden }
}
