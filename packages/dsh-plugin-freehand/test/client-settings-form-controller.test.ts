import { describe, expect, it } from "vitest"
import { createSettingsForm, type SettingsScope } from "../src/client/settings/form-controller"
import type { PathOp, ScopeSnapshot } from "../src/client/settings/form-state"
import { snapshotOf } from "./settings-fixture"

function fakeScope(initial: ScopeSnapshot) {
  let snapshot = initial
  const listeners = new Set<() => void>()
  const writes: { ops: readonly PathOp[]; revision: number | undefined }[] = []
  let answer: (ops: readonly PathOp[]) => Promise<boolean> = async () => true
  const scope: SettingsScope = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    mutate: (ops, revision) => {
      writes.push({ ops, revision })
      return answer(ops)
    },
  }
  return {
    scope,
    writes,
    listeners,
    answer: (next: (ops: readonly PathOp[]) => Promise<boolean>) => {
      answer = next
    },
    replace: (next: ScopeSnapshot) => {
      snapshot = next
      for (const listener of [...listeners]) listener()
    },
  }
}

const FABLE = { provider: "lab", model: "lab-fable" }

describe("settings form controller", () => {
  it("publishes the form state with every field", () => {
    const form = createSettingsForm(fakeScope(snapshotOf({})).scope)
    const state = form.store.getSnapshot()
    expect(state).toMatchObject({
      available: true,
      writable: true,
      dirty: false,
      invalid: false,
      saving: false,
      failed: false,
      conflicted: false,
    })
    expect(state.fields.models.draft).toEqual({
      kind: "modelList",
      models: [{ provider: "lab", model: "lab-opus" }],
    })
    expect(Object.keys(state.fields)).toContain("cleanup.intervalMinutes")
  })

  it("is unavailable while the Host does not serve the entry", () => {
    const form = createSettingsForm(fakeScope(snapshotOf({}, { status: "unavailable" })).scope)
    expect(form.store.getSnapshot().available).toBe(false)
  })

  it("stages edits and saves them with the revision read before editing", async () => {
    const fake = fakeScope(snapshotOf({}))
    const form = createSettingsForm(fake.scope)
    form.edit("models", { kind: "modelList", models: [FABLE] })
    form.edit("presetForOtherModels", { kind: "preset", id: "chat" })
    expect(form.store.getSnapshot().dirty).toBe(true)
    fake.answer(async () => {
      fake.replace(snapshotOf({ models: [FABLE], presetForOtherModels: "chat" }, { revision: 4 }))
      return true
    })
    await form.save()
    expect(fake.writes).toEqual([
      {
        revision: 3,
        ops: [
          { op: "set", path: ["models"], value: [FABLE] },
          { op: "set", path: ["presetForOtherModels"], value: "chat" },
        ],
      },
    ])
    const state = form.store.getSnapshot()
    expect(state.dirty).toBe(false)
    expect(state.conflicted).toBe(false)
    expect(state.fields.presetForOtherModels).toMatchObject({
      draft: { kind: "preset", id: "chat" },
      overridden: true,
    })
  })

  it("keeps the drafts when the Host refuses the save", async () => {
    const fake = fakeScope(snapshotOf({}))
    const form = createSettingsForm(fake.scope)
    form.edit("childPreset", { kind: "preset", id: "chat" })
    fake.answer(async () => false)
    await form.save()
    const state = form.store.getSnapshot()
    expect(state.failed).toBe(true)
    expect(state.dirty).toBe(true)
    expect(state.fields.childPreset.draft).toEqual({ kind: "preset", id: "chat" })
  })

  it("keeps the drafts when the save throws", async () => {
    const fake = fakeScope(snapshotOf({}))
    const form = createSettingsForm(fake.scope)
    form.edit("childPreset", { kind: "preset", id: "chat" })
    fake.answer(async () => {
      throw new Error("offline")
    })
    await form.save()
    expect(form.store.getSnapshot()).toMatchObject({ failed: true, dirty: true, saving: false })
  })

  it("does not write a blocked or read-only form", async () => {
    const fake = fakeScope(snapshotOf({}))
    const form = createSettingsForm(fake.scope)
    form.edit("models", { kind: "modelList", models: [] })
    expect(form.store.getSnapshot().invalid).toBe(true)
    await form.save()
    const readOnly = fakeScope(snapshotOf({}, { writable: false }))
    const other = createSettingsForm(readOnly.scope)
    other.edit("childPreset", { kind: "preset", id: "chat" })
    await other.save()
    expect(fake.writes).toEqual([])
    expect(readOnly.writes).toEqual([])
  })

  it("marks a conflict when the settings change under the drafts and keeps them", async () => {
    const fake = fakeScope(snapshotOf({}))
    const form = createSettingsForm(fake.scope)
    form.edit("childPreset", { kind: "preset", id: "chat" })
    fake.replace(snapshotOf({ bashTimeoutSeconds: 60 }, { revision: 5 }))
    const state = form.store.getSnapshot()
    expect(state.conflicted).toBe(true)
    expect(state.invalid).toBe(true)
    expect(state.fields.childPreset.draft).toEqual({ kind: "preset", id: "chat" })
    await form.save()
    expect(fake.writes).toEqual([])
  })

  it("drops drafts that the new settings already hold instead of marking a conflict", () => {
    const fake = fakeScope(snapshotOf({}))
    const form = createSettingsForm(fake.scope)
    form.edit("childPreset", { kind: "preset", id: "chat" })
    fake.replace(snapshotOf({ childPreset: "chat" }, { revision: 5 }))
    expect(form.store.getSnapshot()).toMatchObject({ conflicted: false, dirty: false })
  })

  it("discards drafts, the failure, and the conflict", () => {
    const fake = fakeScope(snapshotOf({}))
    const form = createSettingsForm(fake.scope)
    form.edit("childPreset", { kind: "preset", id: "chat" })
    fake.replace(snapshotOf({ bashTimeoutSeconds: 60 }, { revision: 5 }))
    form.discard()
    expect(form.store.getSnapshot()).toMatchObject({ dirty: false, conflicted: false })
    expect(form.store.getSnapshot().fields.bashTimeoutSeconds.draft).toEqual({
      kind: "integer",
      text: "60",
    })
  })

  it("ignores edits while saving and after dispose", async () => {
    const fake = fakeScope(snapshotOf({}))
    const form = createSettingsForm(fake.scope)
    form.edit("childPreset", { kind: "preset", id: "chat" })
    let release: (value: boolean) => void = () => {}
    fake.answer(() => new Promise((resolve) => (release = resolve)))
    const saving = form.save()
    expect(form.store.getSnapshot().saving).toBe(true)
    form.edit("presetForOtherModels", { kind: "preset", id: "chat" })
    release(false)
    await saving
    expect(form.store.getSnapshot().fields.presetForOtherModels.draft).toEqual({
      kind: "preset",
      id: "standard",
    })
    form.dispose()
    expect(fake.listeners.size).toBe(0)
  })
})
