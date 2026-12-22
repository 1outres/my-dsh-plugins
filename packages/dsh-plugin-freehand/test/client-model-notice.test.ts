import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { en } from "../src/client/i18n"
import { ModelNotice } from "../src/client/ModelNotice"
import {
  MODEL_NOTICE_SERVICES,
  type ModelNoticeScope,
  NOTICE_SLOT,
  wireModelNotice,
} from "../src/client/model-notice-feature"
import type { NoticeView } from "../src/client/notice-view"
import { createStore } from "../src/client/store"
import type { Translate } from "../src/client/types"

const t: Translate = (key, params = {}) =>
  (en[key] ?? `missing:${key}`).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]))

const OPUS = { provider: "claude-subscription", model: "claude-opus-5-5" }
const FLASH = { provider: "deepseek", model: "deepseek-flash" }

function render(view: NoticeView): string {
  return renderToStaticMarkup(
    createElement(ModelNotice, {
      useFreehandModelNotice: <R>(selector: (value: NoticeView) => R) => selector(view),
      t,
      presetName: (preset: { readonly id: string; readonly name?: string }) =>
        preset.name ?? (preset.id === "standard" ? "Standard" : preset.id),
      connect: () => () => {},
      close: () => {},
    }),
  )
}

async function settle(): Promise<void> {
  for (let index = 0; index < 10; index += 1) await Promise.resolve()
}

describe("model notice view", () => {
  it("renders nothing without a notice", () => {
    expect(render({ kind: "none" })).toBe("")
  })

  it("renders the switch notice with a close button", () => {
    const html = render({
      kind: "switched",
      preset: { id: "freehand", name: "Freehand" },
      target: { id: "standard" },
    })
    expect(html).toContain(
      "Freehand is not recommended for this model, so this session switched to Standard.",
    )
    expect(html).toContain('data-kind="switched"')
    expect(html).toContain('aria-label="Close"')
  })

  it("renders the warning as a status line", () => {
    const html = render({
      kind: "warning",
      preset: { id: "freehand", name: "Freehand" },
    })
    expect(html).toContain('role="status"')
    expect(html).toContain('data-kind="warning"')
    expect(html).toContain("Freehand is not recommended for this model.")
  })
})

function fakeScope() {
  const registrations: { options: Record<string, unknown>; component: unknown }[] = []
  const selected: [string, string][] = []
  const errors: string[] = []
  const listeners = new Map<string, () => void>()
  const list = createStore({
    byId: {
      s1: { blank: true, projectionValues: { agentPreset: "freehand" } },
      child: { blank: false, projectionValues: { agentPreset: "freehand" } },
    } as Record<string, { blank: boolean; projectionValues: { agentPreset: string } }>,
  })
  const directory = createStore({
    current: OPUS as { provider: string; model: string } | null,
    groups: [
      { id: "claude-subscription", models: [{ id: "claude-opus-5-5", name: "Opus 5.5" }] },
      { id: "deepseek", models: [{ id: "deepseek-flash", name: "Flash" }] },
    ],
  })
  let rosterReads = 0
  let policyReads = 0
  let documentListener: (namespace: string) => void = () => {}
  const scope: ModelNoticeScope = {
    effect: (run) => {
      run()
    },
    get: (name) =>
      name === "remote.freehandModelPolicy"
        ? {
            read: async () => {
              policyReads += 1
              return {
                ok: true,
                value: { models: [OPUS], presetForOtherModels: "standard" },
              }
            },
          }
        : undefined,
    on: (event, listener) => {
      listeners.set(event, listener)
      return () => {}
    },
    slots: {
      inject: (_name, register) => register(),
      register: (options, component) => {
        registrations.push({ options: options as unknown as Record<string, unknown>, component })
        return () => {}
      },
    },
    remote: {
      $mount: async () => async () => {},
      $on: (event, listener) => {
        documentListener = listener
        listeners.set(event, () => listener("agent-preset-registry"))
        return () => {}
      },
      agentPresets: {
        list: async () => {
          rosterReads += 1
          return {
            ok: true,
            value: {
              presets: [
                { id: "standard", isDefault: false },
                { id: "freehand", name: "Freehand", isDefault: true },
              ],
            },
          }
        },
        select: async (sessionId, preset) => {
          selected.push([sessionId, preset])
          return { ok: true, value: preset }
        },
      },
    },
    sessions: {
      list,
      subagentAddress: (sessionId) => (sessionId === "child" ? {} : undefined),
    },
    modelDirectories: {
      directoryFor: () => ({ store: directory, load: async () => undefined }),
    },
    logger: { error: (message) => errors.push(message) },
    locale: { bind: (namespace) => (key) => `${namespace}:${key}` },
  }
  return {
    scope,
    registrations,
    selected,
    errors,
    list,
    directory,
    listeners,
    rosterReads: () => rosterReads,
    policyReads: () => policyReads,
    documentUpdated: (namespace: string) => documentListener(namespace),
  }
}

describe("model notice wiring", () => {
  it("needs the session, model and preset services", () => {
    expect(MODEL_NOTICE_SERVICES).toEqual([
      "remote",
      "remote.agentPresets",
      "remote.session",
      "sessions",
      "modelDirectories",
    ])
  })

  it("registers the notice above the composer", () => {
    const f = fakeScope()
    wireModelNotice(f.scope)
    expect(f.registrations).toHaveLength(1)
    expect(f.registrations[0]?.options).toMatchObject({
      name: NOTICE_SLOT,
      id: "freehand-model-notice",
      locale: "freehand",
    })
    expect(NOTICE_SLOT).toBe("conversation.input.dock")
    expect(f.registrations[0]?.component).toBe(ModelNotice)
    const inject = f.registrations[0]?.options.inject as (id: string) => {
      presetName: (preset: { id: string; name?: string }) => string
    }
    expect(inject("s1").presetName({ id: "standard" })).toBe(
      "settings.agentPreset:presetStandardName",
    )
  })

  it("switches a blank default freehand session and shows the notice", async () => {
    const f = fakeScope()
    wireModelNotice(f.scope)
    await settle()
    const inject = f.registrations[0]?.options.inject as (id: string) => {
      hooks: { freehandModelNotice: { getSnapshot(): NoticeView } }
      connect: () => () => void
    }
    const entry = inject("s1")
    expect(inject("s1")).toEqual(entry)
    const stop = entry.connect()
    f.directory.set({ ...f.directory.getSnapshot(), current: FLASH })
    await settle()
    expect(f.selected).toEqual([["s1", "standard"]])
    f.list.set({
      byId: {
        ...f.list.getSnapshot().byId,
        s1: { blank: true, projectionValues: { agentPreset: "standard" } },
      },
    })
    expect(entry.hooks.freehandModelNotice.getSnapshot()).toEqual({
      kind: "switched",
      preset: { id: "freehand", name: "Freehand" },
      target: { id: "standard" },
    })
    stop()
  })

  it("shows nothing for a subagent session", async () => {
    const f = fakeScope()
    wireModelNotice(f.scope)
    await settle()
    const inject = f.registrations[0]?.options.inject as (id: string) => {
      hooks: { freehandModelNotice: { getSnapshot(): NoticeView } }
      connect: () => () => void
    }
    const entry = inject("child")
    entry.connect()
    f.directory.set({ ...f.directory.getSnapshot(), current: FLASH })
    await settle()
    expect(entry.hooks.freehandModelNotice.getSnapshot()).toEqual({ kind: "none" })
    expect(f.selected).toEqual([])
  })

  it("reads the roster again when the preset settings change or the connection resets", async () => {
    const f = fakeScope()
    wireModelNotice(f.scope)
    await settle()
    const before = f.rosterReads()
    f.listeners.get("settings/document-updated")?.()
    f.listeners.get("connection/reset")?.()
    await settle()
    expect(f.rosterReads()).toBe(before + 2)
  })

  it("reads the model policy again only when the freehand settings change", async () => {
    const f = fakeScope()
    wireModelNotice(f.scope)
    await settle()
    const policy = f.policyReads()
    const roster = f.rosterReads()
    f.documentUpdated("freehand")
    await settle()
    expect(f.policyReads()).toBe(policy + 1)
    expect(f.rosterReads()).toBe(roster)
    f.documentUpdated("bash-sandbox")
    await settle()
    expect(f.policyReads()).toBe(policy + 1)
    expect(f.rosterReads()).toBe(roster)
  })
})
