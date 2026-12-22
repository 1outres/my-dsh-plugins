import { describe, expect, it } from "vitest"
import { fieldSpec } from "../src/client/settings/fields"
import { fieldView, NO_DRAFTS, planSave, stage } from "../src/client/settings/form-state"
import { snapshotOf } from "./settings-fixture"

const OPUS = { provider: "lab", model: "lab-opus" }
const FABLE = { provider: "lab", model: "lab-fable" }

describe("settings form state", () => {
  it("shows the stored value and whether the user layer carries it", () => {
    const snapshot = snapshotOf({ childPreset: "chat" })
    expect(fieldView(fieldSpec("childPreset"), snapshot, undefined)).toEqual({
      draft: { kind: "preset", id: "chat" },
      overridden: true,
      problem: undefined,
    })
    expect(fieldView(fieldSpec("bridge.maxConnections"), snapshot, undefined)).toEqual({
      draft: { kind: "integer", text: "16" },
      overridden: false,
      problem: undefined,
    })
  })

  it("marks a nested field overridden by its own presence", () => {
    const snapshot = snapshotOf({ bridge: { enabled: false } })
    expect(fieldView(fieldSpec("bridge.enabled"), snapshot, undefined).overridden).toBe(true)
    expect(fieldView(fieldSpec("bridge.deny"), snapshot, undefined).overridden).toBe(false)
  })

  it("shows an edit with its problem", () => {
    const snapshot = snapshotOf({})
    expect(
      fieldView(fieldSpec("bashTimeoutSeconds"), snapshot, {
        kind: "edit",
        draft: { kind: "integer", text: "abc" },
      }),
    ).toEqual({
      draft: { kind: "integer", text: "abc" },
      overridden: true,
      problem: { code: "integer" },
    })
  })

  it("shows a reset as the inherited value", () => {
    const snapshot = snapshotOf({ models: [FABLE] })
    expect(fieldView(fieldSpec("models"), snapshot, { kind: "reset" })).toEqual({
      draft: { kind: "modelList", models: [OPUS] },
      overridden: false,
      problem: undefined,
    })
  })

  it("keeps the stored override state for an edit that changes nothing", () => {
    const snapshot = snapshotOf({})
    expect(
      fieldView(fieldSpec("childPreset"), snapshot, {
        kind: "edit",
        draft: { kind: "preset", id: "standard" },
      }).overridden,
    ).toBe(false)
  })

  it("remembers the revision of the first edit", () => {
    const first = stage(
      NO_DRAFTS,
      "childPreset",
      { kind: "reset" },
      snapshotOf({}, { revision: 4 }),
    )
    const second = stage(
      first,
      "models",
      { kind: "edit", draft: { kind: "modelList", models: [FABLE] } },
      snapshotOf({}, { revision: 9 }),
    )
    expect(second.revision).toBe(4)
    expect([...second.staged.keys()]).toEqual(["childPreset", "models"])
  })

  it("plans nothing without changes", () => {
    const snapshot = snapshotOf({})
    const drafts = stage(
      NO_DRAFTS,
      "childPreset",
      { kind: "edit", draft: { kind: "preset", id: "standard" } },
      snapshot,
    )
    expect(planSave(NO_DRAFTS, snapshot)).toEqual({ kind: "nothing" })
    expect(planSave(drafts, snapshot)).toEqual({ kind: "nothing" })
    expect(
      planSave(stage(NO_DRAFTS, "childPreset", { kind: "reset" }, snapshot), snapshot),
    ).toEqual({
      kind: "nothing",
    })
  })

  it("plans set and unset writes on nested paths in staging order", () => {
    const snapshot = snapshotOf({ childPreset: "chat" })
    let drafts = stage(
      NO_DRAFTS,
      "models",
      { kind: "edit", draft: { kind: "modelList", models: [FABLE, OPUS] } },
      snapshot,
    )
    drafts = stage(drafts, "childPreset", { kind: "reset" }, snapshot)
    drafts = stage(
      drafts,
      "bridge.maxConnections",
      { kind: "edit", draft: { kind: "integer", text: "4" } },
      snapshot,
    )
    expect(planSave(drafts, snapshot)).toEqual({
      kind: "write",
      revision: 3,
      ops: [
        { op: "set", path: ["models"], value: [FABLE, OPUS] },
        { op: "unset", path: ["childPreset"] },
        { op: "set", path: ["bridge", "maxConnections"], value: 4 },
      ],
    })
  })

  it("blocks the save while a draft has a problem", () => {
    const snapshot = snapshotOf({})
    const drafts = stage(
      NO_DRAFTS,
      "models",
      { kind: "edit", draft: { kind: "modelList", models: [] } },
      snapshot,
    )
    expect(planSave(drafts, snapshot)).toEqual({ kind: "blocked" })
  })
})
