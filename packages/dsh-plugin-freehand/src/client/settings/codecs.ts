import type { ModelPrice, ModelRoute } from "../../core/types"
import type { FieldSpec } from "./fields"

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue }

export type Draft =
  | { readonly kind: "integer"; readonly text: string }
  | { readonly kind: "switch"; readonly on: boolean }
  | { readonly kind: "textList"; readonly text: string }
  | { readonly kind: "prices"; readonly text: string }
  | { readonly kind: "modelList"; readonly models: readonly ModelRoute[] }
  | { readonly kind: "preset"; readonly id: string }

export type Problem =
  | { readonly code: "integer" }
  | { readonly code: "min"; readonly limit: number }
  | { readonly code: "max"; readonly limit: number }
  | { readonly code: "json" }
  | { readonly code: "prices" }
  | { readonly code: "models" }
  | { readonly code: "required" }

export type Parsed =
  | { readonly ok: true; readonly value: JsonValue }
  | { readonly ok: false; readonly problem: Problem }

const PRICE_FIELDS: readonly (keyof ModelPrice)[] = ["input", "cacheRead", "cacheWrite", "output"]

const LIST_SEPARATOR = /[,\n]/

export function formatDraft(spec: FieldSpec, value: unknown): Draft {
  switch (spec.kind) {
    case "integer":
      return { kind: "integer", text: typeof value === "number" ? String(value) : "" }
    case "switch":
      return { kind: "switch", on: value === true }
    case "textList":
      return { kind: "textList", text: stringList(value).join(", ") }
    case "prices":
      return { kind: "prices", text: JSON.stringify(value ?? {}, null, 2) }
    case "modelList":
      return { kind: "modelList", models: routeList(value) }
    case "preset":
      return { kind: "preset", id: typeof value === "string" ? value : "" }
  }
}

export function parseDraft(spec: FieldSpec, draft: Draft): Parsed {
  if (spec.kind !== draft.kind) {
    throw new Error(`freehand: field ${spec.id} takes ${spec.kind}, not ${draft.kind}`)
  }
  switch (draft.kind) {
    case "integer":
      return spec.kind === "integer" ? parseInteger(draft.text, spec.limit) : unreachable()
    case "switch":
      return { ok: true, value: draft.on }
    case "textList":
      return { ok: true, value: splitList(draft.text) }
    case "prices":
      return parsePrices(draft.text)
    case "modelList":
      return draft.models.length === 0
        ? { ok: false, problem: { code: "models" } }
        : { ok: true, value: draft.models.map(({ provider, model }) => ({ provider, model })) }
    case "preset":
      return draft.id === ""
        ? { ok: false, problem: { code: "required" } }
        : { ok: true, value: draft.id }
  }
}

export function sameDraft(left: Draft, right: Draft): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function parseInteger(text: string, limit: { min: number; max?: number }): Parsed {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) return { ok: false, problem: { code: "integer" } }
  const value = Number(trimmed)
  if (!Number.isSafeInteger(value)) return { ok: false, problem: { code: "integer" } }
  if (value < limit.min) return { ok: false, problem: { code: "min", limit: limit.min } }
  if (limit.max !== undefined && value > limit.max) {
    return { ok: false, problem: { code: "max", limit: limit.max } }
  }
  return { ok: true, value }
}

function splitList(text: string): string[] {
  return text
    .split(LIST_SEPARATOR)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "")
}

function parsePrices(text: string): Parsed {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, problem: { code: "json" } }
  }
  if (!isRecord(parsed)) return { ok: false, problem: { code: "prices" } }
  const table: Record<string, Record<string, number>> = {}
  for (const [key, price] of Object.entries(parsed)) {
    if (!isPrice(price)) return { ok: false, problem: { code: "prices" } }
    table[key] = Object.fromEntries(PRICE_FIELDS.map((field) => [field, price[field]]))
  }
  return { ok: true, value: table }
}

function isPrice(value: unknown): value is Record<keyof ModelPrice, number> {
  if (!isRecord(value)) return false
  const keys = Object.keys(value)
  return (
    keys.length === PRICE_FIELDS.length &&
    PRICE_FIELDS.every((field) => {
      const price = value[field]
      return typeof price === "number" && Number.isFinite(price) && price >= 0
    })
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : []
}

function routeList(value: unknown): ModelRoute[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) =>
    isRecord(entry) && typeof entry.provider === "string" && typeof entry.model === "string"
      ? [{ provider: entry.provider, model: entry.model }]
      : [],
  )
}

function unreachable(): never {
  throw new Error("freehand: a draft does not match its field")
}

export function draftOf<K extends Draft["kind"]>(
  draft: Draft,
  kind: K,
): Extract<Draft, { kind: K }> {
  if (draft.kind !== kind) throw new Error(`freehand: expected a ${kind} draft, got ${draft.kind}`)
  return draft as Extract<Draft, { kind: K }>
}
