import { describe, expect, it } from "vitest"
import { createSessionGuard, type PresetSelection } from "../src/client/model-guard"
import type { PolicyState } from "../src/client/policy-reader"
import { createStore } from "../src/client/store"
import type { SessionFacts } from "../src/core/model-notice"

const OPUS = { provider: "claude-subscription", model: "claude-opus-5-5" }
const FLASH = { provider: "deepseek", model: "deepseek-flash" }
const READY: PolicyState = {
  status: "ready",
  policy: { models: [OPUS], presetForOtherModels: "standard" },
}

function facts(overrides: Partial<SessionFacts> = {}): SessionFacts {
  return { blank: true, preset: "freehand", defaultPreset: "freehand", model: OPUS, ...overrides }
}

async function settle(): Promise<void> {
  for (let index = 0; index < 5; index += 1) await Promise.resolve()
}

function harness(answer: PresetSelection = { ok: true }) {
  const factsStore = createStore<SessionFacts | null>(null)
  const policy = createStore<PolicyState>({ status: "loading" })
  const selected: string[] = []
  const reports: string[] = []
  const guard = createSessionGuard({
    facts: factsStore,
    policy,
    selectPreset: async (preset) => {
      selected.push(preset)
      return answer
    },
    report: (message) => reports.push(message),
  })
  return { factsStore, policy, selected, reports, guard }
}

describe("session guard", () => {
  it("waits for the facts and the policy", () => {
    const h = harness()
    const stop = h.guard.connect()
    h.factsStore.set(facts({ model: FLASH }))
    expect(h.selected).toEqual([])
    expect(h.guard.notice.getSnapshot()).toEqual({ kind: "none" })
    stop()
  })

  it("asks the host to switch the preset and then shows the switch notice", async () => {
    const h = harness()
    const stop = h.guard.connect()
    h.policy.set(READY)
    h.factsStore.set(facts())
    h.factsStore.set(facts({ model: FLASH }))
    await settle()
    expect(h.selected).toEqual(["standard"])
    h.factsStore.set(facts({ model: FLASH, preset: "standard" }))
    expect(h.guard.notice.getSnapshot()).toEqual({
      kind: "switched",
      from: "freehand",
      to: "standard",
    })
    h.guard.close()
    expect(h.guard.notice.getSnapshot()).toEqual({ kind: "none" })
    stop()
  })

  it("keeps freehand, warns and reports when the host refuses", async () => {
    const h = harness({ ok: false, message: "locked" })
    const stop = h.guard.connect()
    h.policy.set(READY)
    h.factsStore.set(facts({ model: FLASH }))
    await settle()
    expect(h.reports).toEqual(["freehand: could not switch the preset to standard: locked"])
    expect(h.guard.notice.getSnapshot()).toEqual({ kind: "warning", preset: "freehand" })
    stop()
  })

  it("keeps its memory across connections and ignores changes while disconnected", () => {
    const h = harness()
    h.policy.set(READY)
    h.factsStore.set(facts({ blank: false, model: FLASH }))
    const stop = h.guard.connect()
    expect(h.guard.notice.getSnapshot()).toEqual({ kind: "warning", preset: "freehand" })
    h.guard.close()
    stop()
    h.factsStore.set(facts({ blank: false, model: { provider: "deepseek", model: "chat" } }))
    expect(h.guard.notice.getSnapshot()).toEqual({ kind: "none" })
    const again = h.guard.connect()
    expect(h.guard.notice.getSnapshot()).toEqual({ kind: "warning", preset: "freehand" })
    again()
  })

  it("shows nothing when the policy cannot be read", () => {
    const h = harness()
    const stop = h.guard.connect()
    h.policy.set({ status: "failed", message: "x" })
    h.factsStore.set(facts({ model: FLASH }))
    expect(h.selected).toEqual([])
    expect(h.guard.notice.getSnapshot()).toEqual({ kind: "none" })
    stop()
  })
})
