import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { en, ja } from "../src/client/i18n"
import { createSettingsForm } from "../src/client/settings/form-controller"
import type { SettingsPageState } from "../src/client/settings/settings-feature"
import type { Translate } from "../src/client/types"
import { snapshotOf } from "./settings-fixture"

vi.mock("@deepseek-ai/dsh-client-ui-primitives/client", () => import("./primitives-stub"))

const { SettingsPage } = await import("../src/client/settings/SettingsPage")

function translator(dictionary: Record<string, string>): Translate {
  return (key, params = {}) =>
    (dictionary[key] ?? `missing:${key}`).replace(/\{(\w+)\}/g, (_m, name: string) =>
      String(params[name]),
    )
}

function render(state: SettingsPageState, dictionary = en, view: "page" | "summary" = "page") {
  const noop = () => {}
  return renderToStaticMarkup(
    createElement(SettingsPage, {
      view,
      t: translator(dictionary),
      useFreehandSettings: <R>(selector: (value: SettingsPageState) => R) => selector(state),
      presetName: (preset: { id: string; name?: string }) => preset.name ?? preset.id,
      edit: noop,
      reset: noop,
      save: noop,
      discard: noop,
      retryCatalog: noop,
    }),
  )
}

function stateOf(user: Record<string, unknown>): SettingsPageState {
  const form = createSettingsForm({
    getSnapshot: () => snapshotOf(user),
    subscribe: () => () => {},
    mutate: async () => true,
  })
  return {
    form: form.store.getSnapshot(),
    catalog: {
      status: "ready",
      partial: false,
      providers: [
        {
          id: "lab",
          name: "Lab",
          models: [
            { id: "lab-opus", name: "Opus 5.5" },
            { id: "lab-fable", name: "Fable" },
          ],
        },
      ],
    },
    roster: {
      status: "ready",
      presets: [
        { id: "standard", name: "Standard", isDefault: true },
        { id: "freehand", name: "Freehand", isDefault: false },
      ],
    },
  }
}

describe("settings page view", () => {
  it("gives a one-line summary", () => {
    expect(render(stateOf({}), en, "summary")).toBe(en["settings.summary"])
  })

  it("shows the model policy first with display names and short section names", () => {
    const html = render(stateOf({ childPreset: "gone" }))
    const sections = [...html.matchAll(/<h3[^>]*>(?:<button[^>]*>)?(?:<span>)?([^<]+)/g)].map(
      (match) => match[1],
    )
    expect(sections).toEqual(["Models", "Bash", "Prompt", "Tools", "Cleanup", "Advanced"])
    expect(html).toContain("Opus 5.5")
    expect(html).toContain("Lab · lab/lab-opus")
    expect(html).toContain("Standard")
    expect(html).toContain("gone")
    expect(html).toContain("Not installed")
    expect(html).toContain("Add model")
  })

  it("shows no descriptions, only short labels with units next to the values", () => {
    const html = render(stateOf({}))
    expect(html).not.toContain("fh-set-hint")
    expect(html).toContain(">Timeout<")
    expect(html).toContain(">sec<")
    expect(html).toContain(">chars<")
    expect(html).not.toContain("How long a bash command")
  })

  it("offers a reset only on changed rows and shows no changed tags", () => {
    const html = render(stateOf({ bashTimeoutSeconds: 30 }))
    expect(html.match(/aria-label="Reset to default"/g)).toHaveLength(1)
    expect(html).not.toContain("Changed")
  })

  it("keeps the advanced settings closed until they have a problem", () => {
    expect(render(stateOf({}))).not.toContain("Largest request (bytes)")
    const state = stateOf({})
    const flagged = {
      ...state,
      form: {
        ...state.form,
        fields: {
          ...state.form.fields,
          prices: { ...state.form.fields.prices, problem: { code: "json" as const } },
        },
      },
    }
    expect(render(flagged)).toContain("This is not valid JSON.")
  })

  it("shows a conflict with a way out", () => {
    const state = stateOf({})
    const html = render({ ...state, form: { ...state.form, conflicted: true } })
    expect(html).toContain(en["settings.conflict"])
    expect(html).toContain("Discard my changes")
  })

  it("has every string in Japanese too", () => {
    const missing = Object.keys(en).filter((key) => ja[key] === undefined)
    expect(missing).toEqual([])
    expect(render(stateOf({}), ja)).not.toContain("missing:")
    expect(render(stateOf({}))).not.toContain("missing:")
  })
})

describe("settings strings", () => {
  it("has no description strings left", () => {
    expect(Object.keys(en).filter((key) => key.endsWith(".hint"))).toEqual([])
    expect(Object.keys(ja).filter((key) => key.endsWith(".hint"))).toEqual([])
  })
})
