import {
  type Draft,
  formatDraft,
  type JsonValue,
  type Problem,
  parseDraft,
  sameDraft,
} from "./codecs"
import { FIELDS, type FieldId, type FieldSpec, fieldPath, fieldSpec } from "./fields"

export interface ScopeSnapshot {
  readonly status: "loading" | "ready" | "unavailable"
  readonly value: unknown
  readonly base: unknown
  readonly user: unknown
  readonly revision: number | undefined
  readonly writable: boolean
}

export type Staged = { readonly kind: "edit"; readonly draft: Draft } | { readonly kind: "reset" }

export interface Drafts {
  readonly staged: ReadonlyMap<FieldId, Staged>
  readonly revision: number | undefined
}

export interface FieldView {
  readonly draft: Draft
  readonly overridden: boolean
  readonly problem: Problem | undefined
}

export type PathOp =
  | { readonly op: "set"; readonly path: string[]; readonly value: JsonValue }
  | { readonly op: "unset"; readonly path: string[] }

export type SavePlan =
  | { readonly kind: "nothing" }
  | { readonly kind: "blocked" }
  | {
      readonly kind: "write"
      readonly ops: readonly PathOp[]
      readonly revision: number | undefined
    }

type FieldWrite =
  | { readonly kind: "none" }
  | { readonly kind: "problem"; readonly problem: Problem }
  | { readonly kind: "op"; readonly op: PathOp }

export const NO_DRAFTS: Drafts = { staged: new Map(), revision: undefined }

export function stage(
  drafts: Drafts,
  id: FieldId,
  staged: Staged,
  snapshot: ScopeSnapshot,
): Drafts {
  const next = new Map(drafts.staged)
  next.delete(id)
  next.set(id, staged)
  return {
    staged: next,
    revision: drafts.staged.size === 0 ? snapshot.revision : drafts.revision,
  }
}

export function fieldView(
  spec: FieldSpec,
  snapshot: ScopeSnapshot,
  staged: Staged | undefined,
): FieldView {
  const stored = storedInUser(spec.id, snapshot)
  if (staged === undefined) {
    return { draft: currentDraft(spec, snapshot), overridden: stored, problem: undefined }
  }
  if (staged.kind === "reset") {
    return {
      draft: formatDraft(spec, readPath(snapshot.base, fieldPath(spec.id))),
      overridden: false,
      problem: undefined,
    }
  }
  const write = editWrite(spec, snapshot, staged.draft)
  return {
    draft: staged.draft,
    overridden: write.kind === "none" ? stored : true,
    problem: write.kind === "problem" ? write.problem : undefined,
  }
}

export function planSave(drafts: Drafts, snapshot: ScopeSnapshot): SavePlan {
  const writes = [...drafts.staged].map(([id, staged]) =>
    stagedWrite(fieldSpec(id), snapshot, staged),
  )
  if (writes.some((write) => write.kind === "problem")) return { kind: "blocked" }
  const ops = writes.flatMap((write) => (write.kind === "op" ? [write.op] : []))
  return ops.length === 0 ? { kind: "nothing" } : { kind: "write", ops, revision: drafts.revision }
}

export function fieldViews(drafts: Drafts, snapshot: ScopeSnapshot): Record<FieldId, FieldView> {
  return Object.fromEntries(
    FIELDS.map((spec) => [spec.id, fieldView(spec, snapshot, drafts.staged.get(spec.id))]),
  ) as Record<FieldId, FieldView>
}

function stagedWrite(spec: FieldSpec, snapshot: ScopeSnapshot, staged: Staged): FieldWrite {
  if (staged.kind === "edit") return editWrite(spec, snapshot, staged.draft)
  return storedInUser(spec.id, snapshot)
    ? { kind: "op", op: { op: "unset", path: [...fieldPath(spec.id)] } }
    : { kind: "none" }
}

function editWrite(spec: FieldSpec, snapshot: ScopeSnapshot, draft: Draft): FieldWrite {
  if (sameDraft(draft, currentDraft(spec, snapshot))) return { kind: "none" }
  const parsed = parseDraft(spec, draft)
  return parsed.ok
    ? { kind: "op", op: { op: "set", path: [...fieldPath(spec.id)], value: parsed.value } }
    : { kind: "problem", problem: parsed.problem }
}

function currentDraft(spec: FieldSpec, snapshot: ScopeSnapshot): Draft {
  return formatDraft(spec, readPath(snapshot.value, fieldPath(spec.id)))
}

function storedInUser(id: FieldId, snapshot: ScopeSnapshot): boolean {
  const path = fieldPath(id)
  const parent = readPath(snapshot.user, path.slice(0, -1))
  const key = path.at(-1)
  return key !== undefined && isRecord(parent) && Object.hasOwn(parent, key)
}

function readPath(source: unknown, path: readonly string[]): unknown {
  let current = source
  for (const key of path) {
    if (!isRecord(current)) return undefined
    current = current[key]
  }
  return current
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
