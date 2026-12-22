import { createStore } from "../store"
import type { SnapshotSource } from "../types"
import type { Draft } from "./codecs"
import type { FieldId } from "./fields"
import {
  type Drafts,
  type FieldView,
  fieldViews,
  NO_DRAFTS,
  type PathOp,
  planSave,
  type ScopeSnapshot,
  stage,
} from "./form-state"

export interface SettingsScope {
  getSnapshot(): ScopeSnapshot
  subscribe(listener: () => void): () => void
  mutate(ops: readonly PathOp[], expectedRevision?: number): Promise<boolean>
}

export interface SettingsFormState {
  readonly available: boolean
  readonly writable: boolean
  readonly dirty: boolean
  readonly invalid: boolean
  readonly saving: boolean
  readonly failed: boolean
  readonly conflicted: boolean
  readonly fields: Readonly<Record<FieldId, FieldView>>
}

export interface SettingsFormController {
  readonly store: SnapshotSource<SettingsFormState>
  edit(id: FieldId, draft: Draft): void
  reset(id: FieldId): void
  save(): Promise<void>
  discard(): void
  dispose(): void
}

interface Progress {
  readonly drafts: Drafts
  readonly saving: boolean
  readonly failed: boolean
  readonly conflicted: boolean
}

const IDLE: Progress = { drafts: NO_DRAFTS, saving: false, failed: false, conflicted: false }

export function createSettingsForm(scope: SettingsScope): SettingsFormController {
  let progress = IDLE
  let disposed = false
  const store = createStore(project(scope.getSnapshot(), progress))
  const publish = (): void => store.set(project(scope.getSnapshot(), progress))
  const update = (next: Progress): void => {
    progress = next
    publish()
  }
  const editable = (): boolean => {
    const snapshot = scope.getSnapshot()
    return !disposed && !progress.saving && snapshot.status === "ready" && snapshot.writable
  }
  const unsubscribe = scope.subscribe(() => {
    const snapshot = scope.getSnapshot()
    const { drafts } = progress
    if (!progress.saving && drafts.staged.size > 0 && snapshot.revision !== drafts.revision) {
      progress =
        planSave(drafts, snapshot).kind === "nothing" ? IDLE : { ...progress, conflicted: true }
    }
    publish()
  })

  return {
    store,
    edit: (id, draft) => {
      if (!editable()) return
      const drafts = stage(progress.drafts, id, { kind: "edit", draft }, scope.getSnapshot())
      update({ ...progress, drafts, failed: false })
    },
    reset: (id) => {
      if (!editable()) return
      const drafts = stage(progress.drafts, id, { kind: "reset" }, scope.getSnapshot())
      update({ ...progress, drafts, failed: false })
    },
    save: async () => {
      if (!editable() || progress.conflicted) return
      const plan = planSave(progress.drafts, scope.getSnapshot())
      if (plan.kind !== "write") return
      update({ ...progress, saving: true, failed: false })
      let landed = false
      try {
        landed = await scope.mutate(plan.ops, plan.revision)
      } catch {
        landed = false
      }
      if (disposed) return
      update(landed ? IDLE : { ...progress, saving: false, failed: true })
    },
    discard: () => {
      if (disposed || progress.saving) return
      update(IDLE)
    },
    dispose: () => {
      disposed = true
      unsubscribe()
    },
  }
}

function project(snapshot: ScopeSnapshot, progress: Progress): SettingsFormState {
  const plan = planSave(progress.drafts, snapshot)
  return {
    available: snapshot.status === "ready",
    writable: snapshot.writable,
    dirty: plan.kind !== "nothing",
    invalid: plan.kind === "blocked" || progress.conflicted,
    saving: progress.saving,
    failed: progress.failed,
    conflicted: progress.conflicted,
    fields: fieldViews(progress.drafts, snapshot),
  }
}
