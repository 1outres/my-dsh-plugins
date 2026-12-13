import {
  MEMO_QUESTION_IDS,
  type MemoQuestionId,
  type PaperDetail,
  type PaperId,
  type PaperMemo,
  type ReferenceId,
} from "../../shared/model"
import type { PaperReaderBridge } from "../bridge"
import type { ClientError } from "../types"
import { createSnapshotStore } from "./store"

export type MemoSaveStatus = "idle" | "dirty" | "saving" | "saved" | "conflict" | "error"

export interface MemoDraftState {
  readonly paperId: PaperId | null
  readonly draft: PaperMemo | null
  readonly serverMemo: PaperMemo | null
  readonly baseRevision: number
  readonly status: MemoSaveStatus
  readonly error: ClientError | null
}

const empty: MemoDraftState = {
  paperId: null,
  draft: null,
  serverMemo: null,
  baseRevision: 0,
  status: "idle",
  error: null,
}

export const MEMO_AUTOSAVE_DELAY_MS = 400

export function createMemoDraftStore(
  bridge: PaperReaderBridge,
  options: {
    readonly debounceMs?: number
    readonly onDetail?: (detail: PaperDetail) => void
  } = {},
) {
  const store = createSnapshotStore<MemoDraftState>(empty)
  const debounceMs = options.debounceMs ?? MEMO_AUTOSAVE_DELAY_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  let generation = 0
  let saving = false
  let saveAgain = false

  const clearTimer = (): void => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }

  const save = async (): Promise<void> => {
    clearTimer()
    const current = store.getSnapshot()
    if (
      saving ||
      current.paperId === null ||
      current.draft === null ||
      current.status !== "dirty"
    ) {
      return
    }
    saving = true
    saveAgain = false
    const ownGeneration = generation
    const paperId = current.paperId
    const baseRevision = current.baseRevision
    const submitted = current.draft
    store.update((state) => ({ ...state, status: "saving", error: null }))
    const result = await bridge.saveMemo(paperId, baseRevision, submitted)
    saving = false
    if (ownGeneration !== generation) return
    if (result.status === "ok") {
      const latest = store.getSnapshot()
      const editedDuringSave = latest.draft !== submitted
      store.update((state) => ({
        ...state,
        serverMemo: result.value,
        baseRevision: result.value.revision,
        draft: editedDuringSave ? state.draft : result.value,
        status: editedDuringSave ? "dirty" : "saved",
        error: null,
      }))
      if (editedDuringSave || saveAgain) timer = setTimeout(() => void save(), debounceMs)
      return
    }
    if (result.error.code === "memo_conflict") {
      const latest = store.getSnapshot()
      store.update((state) => ({
        ...state,
        draft: latest.draft ?? submitted,
        status: "conflict",
        error: result.error,
      }))
      // Refresh the authoritative whole detail, but never replace the user's preserved draft.
      const detail = await bridge.paper(paperId)
      if (ownGeneration !== generation || detail.status === "error") return
      options.onDetail?.(detail.value)
      store.update((state) => ({
        ...state,
        serverMemo: detail.value.memo,
        baseRevision: detail.value.memo.revision,
        status: "conflict",
      }))
      return
    }
    store.update((state) => ({ ...state, status: "error", error: result.error }))
  }

  const schedule = (): void => {
    clearTimer()
    timer = setTimeout(() => void save(), debounceMs)
  }

  return {
    ...store,
    load(paperId: PaperId, memo: PaperMemo) {
      const state = store.getSnapshot()
      if (state.paperId !== paperId) {
        generation += 1
        clearTimer()
        saving = false
        store.set({
          paperId,
          draft: memo,
          serverMemo: memo,
          baseRevision: memo.revision,
          status: "idle",
          error: null,
        })
        return
      }
      if (
        state.status === "dirty" ||
        state.status === "saving" ||
        state.status === "conflict" ||
        state.status === "error"
      ) {
        store.update((current) => ({ ...current, serverMemo: memo }))
        return
      }
      store.set({
        ...state,
        draft: memo,
        serverMemo: memo,
        baseRevision: memo.revision,
        error: null,
      })
    },
    edit(question: MemoQuestionId, text: string) {
      const state = store.getSnapshot()
      if (state.draft === null || state.status === "conflict") return
      store.set({
        ...state,
        draft: { ...state.draft, [question]: { ...state.draft[question], text } },
        status: "dirty",
        error: null,
      })
      schedule()
    },
    toggleReference(referenceId: ReferenceId) {
      const state = store.getSnapshot()
      if (state.draft === null || state.status === "conflict") return
      const selected = state.draft.q6.referenceIds.includes(referenceId)
      const referenceIds = selected
        ? state.draft.q6.referenceIds.filter((id) => id !== referenceId)
        : [...state.draft.q6.referenceIds, referenceId]
      store.set({
        ...state,
        draft: { ...state.draft, q6: { ...state.draft.q6, referenceIds } },
        status: "dirty",
        error: null,
      })
      schedule()
    },
    flush: save,
    retry() {
      const state = store.getSnapshot()
      if (state.status !== "error" || state.draft === null) return
      store.set({ ...state, status: "dirty", error: null })
      void save()
    },
    reapply() {
      const state = store.getSnapshot()
      if (state.status !== "conflict" || state.draft === null) return
      store.set({ ...state, status: "dirty", error: null })
      void save()
    },
    useServerMemo() {
      const state = store.getSnapshot()
      if (state.serverMemo === null) return
      generation += 1
      clearTimer()
      store.set({
        ...state,
        draft: state.serverMemo,
        baseRevision: state.serverMemo.revision,
        status: "idle",
        error: null,
      })
    },
    unansweredQuestions(): readonly MemoQuestionId[] {
      const draft = store.getSnapshot().draft
      if (draft === null) return [...MEMO_QUESTION_IDS]
      return MEMO_QUESTION_IDS.filter(
        (id) =>
          draft[id].text.trim().length === 0 && (id !== "q6" || draft.q6.referenceIds.length === 0),
      )
    },
    dispose() {
      generation += 1
      clearTimer()
    },
  }
}

export type MemoDraftStore = ReturnType<typeof createMemoDraftStore>
