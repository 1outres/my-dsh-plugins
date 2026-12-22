import { describe, expect, it } from "vitest"
import {
  closeNotice,
  INITIAL_MEMORY,
  type NoticeMemory,
  noticeOf,
  observe,
  type SessionFacts,
  switchRefused,
} from "../src/core/model-notice"
import type { ModelPolicy } from "../src/core/model-policy"

const OPUS = { provider: "claude-subscription", model: "claude-opus-5-5" }
const FABLE = { provider: "claude-subscription", model: "claude-fable-5-2" }
const FLASH = { provider: "deepseek", model: "deepseek-flash" }
const CHAT = { provider: "deepseek", model: "deepseek-chat" }

const POLICY: ModelPolicy = { models: [OPUS, FABLE], presetForOtherModels: "standard" }

function facts(overrides: Partial<SessionFacts> = {}): SessionFacts {
  return {
    blank: true,
    preset: "freehand",
    defaultPreset: "freehand",
    model: OPUS,
    ...overrides,
  }
}

function run(steps: readonly SessionFacts[], policy: ModelPolicy = POLICY) {
  let memory: NoticeMemory = INITIAL_MEMORY
  const effects: unknown[] = []
  for (const step of steps) {
    const result = observe(memory, step, policy)
    memory = result.memory
    effects.push(result.effect)
  }
  return { memory, effects }
}

describe("freehand model notice", () => {
  it("does nothing while freehand runs an allowed model", () => {
    const { memory, effects } = run([facts()])
    expect(effects).toEqual([{ kind: "none" }])
    expect(noticeOf(memory, POLICY)).toEqual({ kind: "none" })
  })

  it("switches a blank default freehand session when the person picks another model", () => {
    const { memory, effects } = run([facts(), facts({ model: FLASH })])
    expect(effects).toEqual([{ kind: "none" }, { kind: "switch", to: "standard" }])
    expect(noticeOf(memory, POLICY)).toEqual({ kind: "none" })
  })

  it("shows the switch notice once the session runs the other preset", () => {
    const { memory } = run([
      facts(),
      facts({ model: FLASH }),
      facts({ model: FLASH, preset: "standard" }),
    ])
    expect(noticeOf(memory, POLICY)).toEqual({
      kind: "switched",
      from: "freehand",
      to: "standard",
    })
  })

  it("asks for one switch only while the host has not answered", () => {
    const { effects } = run([
      facts({ model: FLASH }),
      facts({ model: FLASH }),
      facts({ model: CHAT }),
    ])
    expect(effects).toEqual([
      { kind: "switch", to: "standard" },
      { kind: "none" },
      { kind: "none" },
    ])
  })

  it("switches a new blank session that opens on default freehand with another model", () => {
    const { effects } = run([facts({ model: FLASH })])
    expect(effects).toEqual([{ kind: "switch", to: "standard" }])
  })

  it("uses the configured preset for other models", () => {
    const policy = { ...POLICY, presetForOtherModels: "chat" }
    const { effects } = run([facts({ model: FLASH })], policy)
    expect(effects).toEqual([{ kind: "switch", to: "chat" }])
  })

  it("treats the creator variant as freehand", () => {
    const { effects, memory } = run([
      facts({ preset: "freehand-creator", defaultPreset: "freehand-creator", model: FLASH }),
      facts({ preset: "standard", defaultPreset: "freehand-creator", model: FLASH }),
    ])
    expect(effects[0]).toEqual({ kind: "switch", to: "standard" })
    expect(noticeOf(memory, POLICY)).toEqual({
      kind: "switched",
      from: "freehand-creator",
      to: "standard",
    })
  })

  it("does not switch back when the person picks an allowed model after the switch", () => {
    const { memory, effects } = run([
      facts({ model: FLASH }),
      facts({ model: FLASH, preset: "standard" }),
      facts({ model: OPUS, preset: "standard" }),
    ])
    expect(effects).toEqual([
      { kind: "switch", to: "standard" },
      { kind: "none" },
      { kind: "none" },
    ])
    expect(noticeOf(memory, POLICY)).toEqual({
      kind: "switched",
      from: "freehand",
      to: "standard",
    })
  })

  it("closes the switch notice for good in that session", () => {
    const switched = run([facts({ model: FLASH }), facts({ model: FLASH, preset: "standard" })])
    const closed = closeNotice(switched.memory)
    expect(noticeOf(closed, POLICY)).toEqual({ kind: "none" })
    const later = observe(closed, facts({ model: CHAT, preset: "standard" }), POLICY)
    expect(later.effect).toEqual({ kind: "none" })
    expect(noticeOf(later.memory, POLICY)).toEqual({ kind: "none" })
  })

  it("drops the switch notice when the person picks another preset", () => {
    const { memory } = run([
      facts({ model: FLASH }),
      facts({ model: FLASH, preset: "standard" }),
      facts({ model: FLASH, preset: "chat" }),
    ])
    expect(noticeOf(memory, POLICY)).toEqual({ kind: "none" })
  })

  it("drops the switch notice when the session starts", () => {
    const { memory } = run([
      facts({ model: FLASH }),
      facts({ model: FLASH, preset: "standard" }),
      facts({ model: FLASH, preset: "standard", blank: false }),
    ])
    expect(noticeOf(memory, POLICY)).toEqual({ kind: "none" })
  })

  it("keeps freehand and warns when the person picks freehand with another model", () => {
    const { memory, effects } = run([
      facts({ model: FLASH }),
      facts({ model: FLASH, preset: "standard" }),
      facts({ model: FLASH, preset: "freehand" }),
    ])
    expect(effects).toEqual([
      { kind: "switch", to: "standard" },
      { kind: "none" },
      { kind: "none" },
    ])
    expect(noticeOf(memory, POLICY)).toEqual({ kind: "warning", preset: "freehand" })
  })

  it("keeps freehand when a blank session opens on freehand that is not the default", () => {
    const { memory, effects } = run([facts({ model: FLASH, defaultPreset: "standard" })])
    expect(effects).toEqual([{ kind: "none" }])
    expect(noticeOf(memory, POLICY)).toEqual({ kind: "warning", preset: "freehand" })
  })

  it("keeps a picked freehand when the person changes to another model later", () => {
    const { memory, effects } = run([
      facts({ preset: "standard", defaultPreset: "standard" }),
      facts({ preset: "freehand", defaultPreset: "standard" }),
      facts({ preset: "freehand", defaultPreset: "standard", model: FLASH }),
    ])
    expect(effects).toEqual([{ kind: "none" }, { kind: "none" }, { kind: "none" }])
    expect(noticeOf(memory, POLICY)).toEqual({ kind: "warning", preset: "freehand" })
  })

  it("forgets the pick when the person leaves freehand", () => {
    const { effects } = run([
      facts({ preset: "freehand", defaultPreset: "standard" }),
      facts({ preset: "chat", defaultPreset: "standard" }),
      facts({ preset: "chat", defaultPreset: "standard", model: FLASH }),
    ])
    expect(effects).toEqual([{ kind: "none" }, { kind: "none" }, { kind: "none" }])
  })

  it("warns in a started freehand session and never switches it", () => {
    const { memory, effects } = run([facts({ blank: false, model: FLASH })])
    expect(effects).toEqual([{ kind: "none" }])
    expect(noticeOf(memory, POLICY)).toEqual({ kind: "warning", preset: "freehand" })
  })

  it("warns instead of switching when the preset for other models is freehand", () => {
    const policy = { ...POLICY, presetForOtherModels: "freehand" }
    const { memory, effects } = run([facts({ model: FLASH })], policy)
    expect(effects).toEqual([{ kind: "none" }])
    expect(noticeOf(memory, policy)).toEqual({ kind: "warning", preset: "freehand" })
  })

  it("hides a closed warning until the model changes to another model outside the list", () => {
    const warned = run([facts({ blank: false, model: FLASH })])
    const closed = closeNotice(warned.memory)
    expect(noticeOf(closed, POLICY)).toEqual({ kind: "none" })
    const same = observe(closed, facts({ blank: false, model: FLASH }), POLICY).memory
    expect(noticeOf(same, POLICY)).toEqual({ kind: "none" })
    const allowed = observe(same, facts({ blank: false, model: OPUS }), POLICY).memory
    expect(noticeOf(allowed, POLICY)).toEqual({ kind: "none" })
    const other = observe(allowed, facts({ blank: false, model: CHAT }), POLICY).memory
    expect(noticeOf(other, POLICY)).toEqual({ kind: "warning", preset: "freehand" })
  })

  it("keeps freehand and warns when the host refuses the switch", () => {
    const asked = run([facts({ model: FLASH })])
    const refused = switchRefused(asked.memory)
    expect(noticeOf(refused, POLICY)).toEqual({ kind: "warning", preset: "freehand" })
    const next = observe(refused, facts({ model: CHAT }), POLICY)
    expect(next.effect).toEqual({ kind: "none" })
    expect(noticeOf(next.memory, POLICY)).toEqual({ kind: "warning", preset: "freehand" })
  })

  it("shows no switch notice when the session lands on another preset", () => {
    const { memory } = run([facts({ model: FLASH }), facts({ model: FLASH, preset: "chat" })])
    expect(noticeOf(memory, POLICY)).toEqual({ kind: "none" })
  })

  it("shows nothing before the first observation", () => {
    expect(noticeOf(INITIAL_MEMORY, POLICY)).toEqual({ kind: "none" })
  })
})
