import { describe, expect, it, vi } from "vitest"
import type { SettingsScope } from "../src/client/settings/form-controller"
import { SettingsPage } from "../src/client/settings/SettingsPage"
import {
  ROW_CONFIG_KEYS,
  ROW_CONFIG_SLOT,
  type RowConfigOptions,
  SETTINGS_SERVICES,
  type SettingsPageEntry,
  type SettingsPageScope,
  wireSettingsPage,
} from "../src/client/settings/settings-feature"
import { snapshotOf } from "./settings-fixture"

vi.mock("@deepseek-ai/dsh-client-ui-primitives/client", () => import("./primitives-stub"))

async function settle(): Promise<void> {
  for (let index = 0; index < 10; index += 1) await Promise.resolve()
}

function fakeScope() {
  const registrations: { options: RowConfigOptions; component: unknown }[] = []
  const injected: string[] = []
  const served: string[][] = []
  const forms: string[] = []
  const disposers: (() => void)[] = []
  const events = new Map<string, (namespace: string) => void>()
  let register: ((served: ReadonlySet<string>) => () => void) | undefined
  let catalogReads = 0
  let rosterReads = 0
  const settings: SettingsScope = {
    getSnapshot: () => snapshotOf({}),
    subscribe: () => () => {},
    mutate: async () => true,
  }
  const scope: SettingsPageScope = {
    effect: (run) => {
      disposers.push(run())
    },
    on: (event, listener) => {
      events.set(event, listener)
      return () => {}
    },
    slots: {
      inject: (name, add) => {
        injected.push(name)
        return add()
      },
      register: (options, component) => {
        registrations.push({ options, component })
        return () => {
          registrations.splice(
            registrations.findIndex((entry) => entry.options === options),
            1,
          )
        }
      },
    },
    configForms: {
      get: (namespace) => {
        forms.push(namespace)
        return settings
      },
      whileServed: (namespaces, add) => {
        served.push([...namespaces])
        register = add
        return () => {}
      },
    },
    remote: {
      $on: (event: string, listener: (namespace: string) => void) => {
        events.set(event, listener)
        return () => {}
      },
      models: {
        catalog: async () => {
          catalogReads += 1
          return {
            ok: true,
            value: {
              groups: [{ id: "lab", name: "Lab", models: [{ id: "lab-opus", name: "Opus 5.5" }] }],
              failures: [],
            },
          }
        },
      },
      agentPresets: {
        list: async () => {
          rosterReads += 1
          return { ok: true, value: { presets: [{ id: "standard", isDefault: true }] } }
        },
      },
    },
    locale: { bind: (namespace) => (key) => `${namespace}:${key}` },
  }
  return {
    scope,
    registrations,
    injected,
    served,
    forms,
    disposers,
    events,
    serve: () => register?.(new Set(["freehand"])),
    catalogReads: () => catalogReads,
    rosterReads: () => rosterReads,
  }
}

describe("settings page wiring", () => {
  it("needs the settings forms and the model and preset remotes", () => {
    expect(SETTINGS_SERVICES).toEqual([
      "configForms",
      "remote",
      "remote.models",
      "remote.agentPresets",
    ])
  })

  it("registers the page for the freehand row of both bundles while the Host serves it", () => {
    const f = fakeScope()
    wireSettingsPage(f.scope)
    expect(f.forms).toEqual(["freehand"])
    expect(f.served).toEqual([["freehand"]])
    expect(f.registrations).toEqual([])
    const stop = f.serve()
    expect(f.injected).toEqual([ROW_CONFIG_SLOT])
    expect(ROW_CONFIG_SLOT).toBe("plugins.row.config")
    expect(ROW_CONFIG_KEYS).toEqual([
      "@loutres/dsh-plugin-freehand#freehand",
      "@loutres/dsh-plugins#freehand",
    ])
    expect(f.registrations.map((entry) => entry.options)).toMatchObject([
      { name: ROW_CONFIG_SLOT, key: ROW_CONFIG_KEYS[0], locale: "freehand" },
      { name: ROW_CONFIG_SLOT, key: ROW_CONFIG_KEYS[1], locale: "freehand" },
    ])
    expect(f.registrations.every((entry) => entry.component === SettingsPage)).toBe(true)
    stop?.()
    expect(f.registrations).toEqual([])
  })

  it("gives the page the form, the models, and the presets in one state", async () => {
    const f = fakeScope()
    wireSettingsPage(f.scope)
    f.serve()
    await settle()
    const entry = f.registrations[0]?.options.inject() as SettingsPageEntry
    const state = entry.hooks.freehandSettings.getSnapshot()
    expect(state.catalog).toMatchObject({ status: "ready" })
    expect(state.roster).toMatchObject({ status: "ready" })
    expect(state.form.dirty).toBe(false)
    entry.edit("childPreset", { kind: "preset", id: "chat" })
    expect(entry.hooks.freehandSettings.getSnapshot().form.dirty).toBe(true)
    expect(entry.presetName({ id: "standard" })).toBe("settings.agentPreset:presetStandardName")
  })

  it("reads the models and presets again when they may have changed", async () => {
    const f = fakeScope()
    wireSettingsPage(f.scope)
    await settle()
    expect([f.catalogReads(), f.rosterReads()]).toEqual([1, 1])
    f.events.get("llm/adapters-updated")?.("")
    await settle()
    expect([f.catalogReads(), f.rosterReads()]).toEqual([2, 1])
    f.events.get("settings/document-updated")?.("agent-preset-registry")
    await settle()
    expect([f.catalogReads(), f.rosterReads()]).toEqual([3, 2])
    f.events.get("connection/reset")?.("")
    await settle()
    expect([f.catalogReads(), f.rosterReads()]).toEqual([4, 3])
    f.serve()
    const entry = f.registrations[0]?.options.inject() as SettingsPageEntry
    entry.retryCatalog()
    await settle()
    expect(f.catalogReads()).toBe(5)
  })
})
