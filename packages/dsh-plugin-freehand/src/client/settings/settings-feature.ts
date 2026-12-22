import type { ComponentType } from "react"
import { SETTINGS_NAMESPACE } from "../../settings-contract"
import { NAMESPACE } from "../namespace"
import { PRESET_LOCALE, type PresetName, presetName } from "../preset-label"
import { type AgentPresetsRemote, createRosterSource, type RosterState } from "../roster-source"
import { deriveStore } from "../store"
import type { SnapshotSource } from "../types"
import { type CatalogState, createCatalogSource, type ModelsRemote } from "./catalog"
import type { Draft } from "./codecs"
import type { FieldId } from "./fields"
import { createSettingsForm, type SettingsFormState, type SettingsScope } from "./form-controller"
import { SettingsPage } from "./SettingsPage"

export const SETTINGS_SERVICES = ["configForms", "remote", "remote.models", "remote.agentPresets"]

export const ROW_CONFIG_SLOT = "plugins.row.config"

const ROW_ID = "freehand"

export const ROW_CONFIG_KEYS = [
  `@loutres/dsh-plugin-freehand#${ROW_ID}`,
  `@loutres/dsh-plugins#${ROW_ID}`,
] as const

const PRESET_SETTINGS = "agent-preset-registry"

export interface SettingsPageState {
  readonly form: SettingsFormState
  readonly catalog: CatalogState
  readonly roster: RosterState
}

export interface SettingsPageEntry {
  readonly hooks: { readonly freehandSettings: SnapshotSource<SettingsPageState> }
  readonly presetName: PresetName
  readonly edit: (id: FieldId, draft: Draft) => void
  readonly reset: (id: FieldId) => void
  readonly save: () => void
  readonly discard: () => void
  readonly retryCatalog: () => void
}

export interface RowConfigOptions {
  readonly name: string
  readonly key: string
  readonly locale: string
  readonly inject: () => SettingsPageEntry
}

export interface SettingsPageScope {
  effect(run: () => () => void, label?: string): void
  on(event: "connection/reset", listener: () => void): () => void
  readonly slots: {
    inject(name: string, register: () => () => void): () => void
    register(options: RowConfigOptions, component: ComponentType<never>): () => void
  }
  readonly configForms: {
    get(namespace: string): SettingsScope
    whileServed(
      namespaces: readonly string[],
      register: (served: ReadonlySet<string>) => () => void,
    ): () => void
  }
  readonly remote: {
    $on(
      event: "llm/adapters-updated" | "settings/document-updated",
      listener: (namespace: string) => void,
    ): () => void
    readonly models: ModelsRemote
    readonly agentPresets: AgentPresetsRemote
  }
  readonly locale: { bind(namespace: string): (key: string) => string }
}

export function wireSettingsPage(scope: SettingsPageScope): void {
  const form = createSettingsForm(scope.configForms.get(SETTINGS_NAMESPACE))
  const catalog = createCatalogSource(scope.remote.models)
  const roster = createRosterSource(scope.remote.agentPresets)
  const state = deriveStore(
    [form.store, catalog.store, roster.store] as const,
    ([formState, catalogState, rosterState]) => ({
      form: formState,
      catalog: catalogState,
      roster: rosterState,
    }),
  )
  const entry: SettingsPageEntry = {
    hooks: { freehandSettings: state },
    presetName: (preset) => presetName(preset, scope.locale.bind(PRESET_LOCALE)),
    edit: form.edit,
    reset: form.reset,
    save: () => {
      void form.save()
    },
    discard: form.discard,
    retryCatalog: () => {
      void catalog.load()
    },
  }

  scope.effect(() => () => form.dispose(), "freehand: settings form")
  scope.effect(() => {
    const stops = [
      scope.on("connection/reset", () => {
        void catalog.load()
        void roster.load()
      }),
      scope.remote.$on("llm/adapters-updated", () => {
        void catalog.load()
      }),
      scope.remote.$on("settings/document-updated", (namespace) => {
        void catalog.load()
        if (namespace === PRESET_SETTINGS) void roster.load()
      }),
    ]
    void catalog.load()
    void roster.load()
    return () => {
      for (const stop of stops) stop()
    }
  }, "freehand: settings sources")
  scope.effect(
    () =>
      scope.configForms.whileServed([SETTINGS_NAMESPACE], () =>
        scope.slots.inject(ROW_CONFIG_SLOT, () => {
          const stops = ROW_CONFIG_KEYS.map((key) =>
            scope.slots.register(
              { name: ROW_CONFIG_SLOT, key, locale: NAMESPACE, inject: () => entry },
              SettingsPage as ComponentType<never>,
            ),
          )
          return () => {
            for (const stop of stops) stop()
          }
        }),
      ),
    "freehand: settings page",
  )
}
