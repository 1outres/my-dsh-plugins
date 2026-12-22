import { type NumberLimit, SETTINGS_LIMITS } from "../../settings-contract"

const { bridge, cleanup } = SETTINGS_LIMITS

export type FieldSpec =
  | {
      readonly id: FieldId
      readonly kind: "integer"
      readonly limit: NumberLimit
      readonly unit: Unit
    }
  | { readonly id: FieldId; readonly kind: "switch" }
  | { readonly id: FieldId; readonly kind: "textList" }
  | { readonly id: FieldId; readonly kind: "prices" }
  | { readonly id: FieldId; readonly kind: "modelList" }
  | { readonly id: FieldId; readonly kind: "preset"; readonly presets: PresetScope }

export type FieldKind = FieldSpec["kind"]

export type Unit =
  | "seconds"
  | "ms"
  | "minutes"
  | "days"
  | "chars"
  | "bytes"
  | "calls"
  | "connections"

export type PresetScope = "any" | "notFreehand"

export type FieldId =
  | "models"
  | "presetForOtherModels"
  | "childPreset"
  | "bashTimeoutSeconds"
  | "toolOutputMaxChars"
  | "outputReadMaxBytes"
  | "instructionMaxChars"
  | "progressUpdates"
  | "droppedReminderSources"
  | "prices"
  | "bridge.enabled"
  | "bridge.deny"
  | "bridge.maxRequestBytes"
  | "bridge.maxTextChars"
  | "bridge.maxQueuePerCall"
  | "bridge.maxConnections"
  | "bridge.requestTimeoutMs"
  | "cleanup.enabled"
  | "cleanup.outputMaxAgeDays"
  | "cleanup.maxOutputBytes"
  | "cleanup.intervalMinutes"

export const FIELDS: readonly FieldSpec[] = [
  { id: "models", kind: "modelList" },
  { id: "presetForOtherModels", kind: "preset", presets: "notFreehand" },
  { id: "childPreset", kind: "preset", presets: "any" },
  {
    id: "bashTimeoutSeconds",
    kind: "integer",
    limit: SETTINGS_LIMITS.bashTimeoutSeconds,
    unit: "seconds",
  },
  {
    id: "toolOutputMaxChars",
    kind: "integer",
    limit: SETTINGS_LIMITS.toolOutputMaxChars,
    unit: "chars",
  },
  {
    id: "outputReadMaxBytes",
    kind: "integer",
    limit: SETTINGS_LIMITS.outputReadMaxBytes,
    unit: "bytes",
  },
  {
    id: "instructionMaxChars",
    kind: "integer",
    limit: SETTINGS_LIMITS.instructionMaxChars,
    unit: "chars",
  },
  { id: "progressUpdates", kind: "switch" },
  { id: "droppedReminderSources", kind: "textList" },
  { id: "prices", kind: "prices" },
  { id: "bridge.enabled", kind: "switch" },
  { id: "bridge.deny", kind: "textList" },
  { id: "bridge.maxRequestBytes", kind: "integer", limit: bridge.maxRequestBytes, unit: "bytes" },
  { id: "bridge.maxTextChars", kind: "integer", limit: bridge.maxTextChars, unit: "chars" },
  { id: "bridge.maxQueuePerCall", kind: "integer", limit: bridge.maxQueuePerCall, unit: "calls" },
  {
    id: "bridge.maxConnections",
    kind: "integer",
    limit: bridge.maxConnections,
    unit: "connections",
  },
  { id: "bridge.requestTimeoutMs", kind: "integer", limit: bridge.requestTimeoutMs, unit: "ms" },
  { id: "cleanup.enabled", kind: "switch" },
  {
    id: "cleanup.outputMaxAgeDays",
    kind: "integer",
    limit: cleanup.outputMaxAgeDays,
    unit: "days",
  },
  { id: "cleanup.maxOutputBytes", kind: "integer", limit: cleanup.maxOutputBytes, unit: "bytes" },
  {
    id: "cleanup.intervalMinutes",
    kind: "integer",
    limit: cleanup.intervalMinutes,
    unit: "minutes",
  },
]

const BY_ID = new Map(FIELDS.map((spec) => [spec.id, spec]))

export function fieldSpec(id: FieldId): FieldSpec {
  const spec = BY_ID.get(id)
  if (spec === undefined) throw new Error(`freehand: the settings page has no field ${id}`)
  return spec
}

export function fieldPath(id: FieldId): readonly string[] {
  return id.split(".")
}

export type SectionId = "models" | "commands" | "prompt" | "bridge" | "cleanup" | "advanced"

export interface SectionSpec {
  readonly id: SectionId
  readonly fields: readonly FieldId[]
  readonly collapsed: boolean
}

export const SECTIONS: readonly SectionSpec[] = [
  { id: "models", fields: ["models", "presetForOtherModels", "childPreset"], collapsed: false },
  { id: "commands", fields: ["bashTimeoutSeconds", "toolOutputMaxChars"], collapsed: false },
  { id: "prompt", fields: ["progressUpdates", "instructionMaxChars"], collapsed: false },
  { id: "bridge", fields: ["bridge.enabled", "bridge.deny"], collapsed: false },
  {
    id: "cleanup",
    fields: [
      "cleanup.enabled",
      "cleanup.outputMaxAgeDays",
      "cleanup.maxOutputBytes",
      "cleanup.intervalMinutes",
    ],
    collapsed: false,
  },
  {
    id: "advanced",
    fields: [
      "outputReadMaxBytes",
      "droppedReminderSources",
      "prices",
      "bridge.maxRequestBytes",
      "bridge.maxTextChars",
      "bridge.maxQueuePerCall",
      "bridge.maxConnections",
      "bridge.requestTimeoutMs",
    ],
    collapsed: true,
  },
]
