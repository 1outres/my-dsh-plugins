import { CREATOR_PRESET_ID, PRESET_ID } from "../preset"
import { type ModelPolicy, modelAllowed, sameModel } from "./model-policy"
import type { ModelRoute } from "./types"

export interface SessionFacts {
  readonly blank: boolean
  readonly preset: string
  readonly defaultPreset: string
  readonly model: ModelRoute
}

export interface SwitchRecord {
  readonly from: string
  readonly to: string
}

export interface NoticeMemory {
  readonly seen: SessionFacts | null
  readonly keepFreehand: boolean
  readonly pendingSwitch: SwitchRecord | null
  readonly switched: SwitchRecord | null
  readonly closedWarning: ModelRoute | null
}

export type NoticeEffect =
  | { readonly kind: "none" }
  | { readonly kind: "switch"; readonly to: string }

export type Notice =
  | { readonly kind: "none" }
  | { readonly kind: "switched"; readonly from: string; readonly to: string }
  | { readonly kind: "warning"; readonly preset: string }

export interface Observation {
  readonly memory: NoticeMemory
  readonly effect: NoticeEffect
}

export const INITIAL_MEMORY: NoticeMemory = {
  seen: null,
  keepFreehand: false,
  pendingSwitch: null,
  switched: null,
  closedWarning: null,
}

const NO_EFFECT: NoticeEffect = { kind: "none" }

const NO_NOTICE: Notice = { kind: "none" }

export function isFreehandPreset(preset: string): boolean {
  return preset === PRESET_ID || preset === CREATOR_PRESET_ID
}

export function observe(
  memory: NoticeMemory,
  facts: SessionFacts,
  policy: ModelPolicy,
): Observation {
  const pendingSwitch = stillPending(memory.pendingSwitch, facts)
  const switched = keptSwitch(
    pendingSwitch === null ? (memory.pendingSwitch ?? memory.switched) : null,
    facts,
  )
  const keepFreehand =
    isFreehandPreset(facts.preset) && (memory.keepFreehand || picked(memory, facts))
  const next: NoticeMemory = { ...memory, seen: facts, keepFreehand, pendingSwitch, switched }
  if (!shouldSwitch(next, facts, policy)) return { memory: next, effect: NO_EFFECT }
  const request = { from: facts.preset, to: policy.presetForOtherModels }
  return {
    memory: { ...next, pendingSwitch: request, switched: null },
    effect: { kind: "switch", to: request.to },
  }
}

export function switchRefused(memory: NoticeMemory): NoticeMemory {
  return { ...memory, pendingSwitch: null, keepFreehand: true }
}

export function closeNotice(memory: NoticeMemory): NoticeMemory {
  if (memory.switched !== null) return { ...memory, switched: null }
  if (memory.seen === null) return memory
  return { ...memory, closedWarning: memory.seen.model }
}

export function noticeOf(memory: NoticeMemory, policy: ModelPolicy): Notice {
  const facts = memory.seen
  if (facts === null) return NO_NOTICE
  if (memory.switched !== null) {
    return { kind: "switched", from: memory.switched.from, to: memory.switched.to }
  }
  if (!warns(memory, facts, policy)) return NO_NOTICE
  return { kind: "warning", preset: facts.preset }
}

function picked(memory: NoticeMemory, facts: SessionFacts): boolean {
  if (memory.seen === null) return facts.preset !== facts.defaultPreset
  return !isFreehandPreset(memory.seen.preset)
}

function stillPending(pending: SwitchRecord | null, facts: SessionFacts): SwitchRecord | null {
  if (pending === null) return null
  return facts.preset === pending.from ? pending : null
}

function keptSwitch(switched: SwitchRecord | null, facts: SessionFacts): SwitchRecord | null {
  if (switched === null) return null
  return facts.blank && facts.preset === switched.to ? switched : null
}

function switchable(facts: SessionFacts, policy: ModelPolicy): boolean {
  return facts.blank && !isFreehandPreset(policy.presetForOtherModels)
}

function outsidePolicy(facts: SessionFacts, policy: ModelPolicy): boolean {
  return isFreehandPreset(facts.preset) && !modelAllowed(policy.models, facts.model)
}

function shouldSwitch(memory: NoticeMemory, facts: SessionFacts, policy: ModelPolicy): boolean {
  return (
    memory.pendingSwitch === null &&
    !memory.keepFreehand &&
    outsidePolicy(facts, policy) &&
    switchable(facts, policy)
  )
}

function warns(memory: NoticeMemory, facts: SessionFacts, policy: ModelPolicy): boolean {
  if (memory.pendingSwitch !== null || !outsidePolicy(facts, policy)) return false
  if (memory.closedWarning !== null && sameModel(memory.closedWarning, facts.model)) return false
  return memory.keepFreehand || !switchable(facts, policy)
}
