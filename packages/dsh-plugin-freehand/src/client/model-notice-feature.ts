import type { ComponentType } from "react"
import { SETTINGS_NAMESPACE } from "../settings-contract"
import { ModelNotice } from "./ModelNotice"
import { createSessionGuard, type PresetSelection } from "./model-guard"
import { NAMESPACE } from "./namespace"
import {
  type DirectoryState,
  factsOf,
  type NoticeView,
  type SessionRow,
  viewOf,
} from "./notice-view"
import { createPolicySource, type PolicyRemoteMount } from "./policy-reader"
import { PRESET_LOCALE, type PresetName, presetName } from "./preset-label"
import type { RemoteResult } from "./remote-types"
import { type AgentPresetsRemote, createRosterSource } from "./roster-source"
import { createStore, deriveStore } from "./store"
import type { SnapshotSource } from "./types"

export const MODEL_NOTICE_SERVICES = [
  "remote",
  "remote.agentPresets",
  "remote.session",
  "sessions",
  "modelDirectories",
]

export const NOTICE_SLOT = "conversation.input.dock"

const NOTICE_ID = "freehand-model-notice"

const NOTICE_ORDER = 30

const PRESET_SETTINGS = "agent-preset-registry"

const NO_VIEW: NoticeView = { kind: "none" }

export interface NoticeSlotOptions {
  readonly name: string
  readonly id: string
  readonly order: number
  readonly locale: string
  readonly inject: (sessionId: string) => NoticeEntry
}

export interface NoticeEntry {
  readonly hooks: { readonly freehandModelNotice: SnapshotSource<NoticeView> }
  readonly presetName: PresetName
  readonly connect: () => () => void
  readonly close: () => void
}

export interface ModelDirectory {
  readonly store: SnapshotSource<DirectoryState>
  load(): Promise<unknown>
}

export interface ModelNoticeScope {
  effect(run: () => () => void, label?: string): void
  get(name: string): unknown
  on(event: "connection/reset", listener: () => void): () => void
  readonly slots: {
    inject(name: string, register: () => () => void): () => void
    register(options: NoticeSlotOptions, component: ComponentType<never>): () => void
  }
  readonly remote: PolicyRemoteMount & {
    $on(event: "settings/document-updated", listener: (namespace: string) => void): () => void
    readonly agentPresets: AgentPresetsRemote & {
      select(sessionId: string, preset: string): Promise<RemoteResult<string>>
    }
  }
  readonly sessions: {
    readonly list: SnapshotSource<{ readonly byId: Readonly<Record<string, SessionRow>> }>
    subagentAddress(sessionId: string): unknown
  }
  readonly modelDirectories: { directoryFor(sessionId: string): ModelDirectory }
  readonly logger: { error(message: string): void }
  readonly locale: { bind(namespace: string): (key: string) => string }
}

const QUIET_VIEW = createStore<NoticeView>(NO_VIEW)

export function wireModelNotice(scope: ModelNoticeScope): void {
  const policy = createPolicySource(scope.remote, (name) => scope.get(name))
  const roster = createRosterSource(scope.remote.agentPresets)
  const entries = new Map<string, NoticeEntry>()
  const report = (message: string): void => scope.logger.error(message)
  const name: PresetName = (preset) => presetName(preset, scope.locale.bind(PRESET_LOCALE))
  const quietEntry: NoticeEntry = {
    hooks: { freehandModelNotice: QUIET_VIEW },
    presetName: name,
    connect: () => () => {},
    close: () => {},
  }
  scope.effect(() => () => policy.dispose(), "freehand: model policy")
  scope.effect(() => {
    const refresh = (): void => {
      void policy.load()
      void roster.load()
    }
    const stops = [
      scope.on("connection/reset", refresh),
      scope.remote.$on("settings/document-updated", (namespace) => {
        if (namespace === PRESET_SETTINGS) void roster.load()
        if (namespace === SETTINGS_NAMESPACE) void policy.load()
      }),
    ]
    refresh()
    return () => {
      for (const stop of stops) stop()
    }
  }, "freehand: model notice sources")

  const selectPreset = async (sessionId: string, preset: string): Promise<PresetSelection> => {
    try {
      const result = await scope.remote.agentPresets.select(sessionId, preset)
      if (!result.ok) return { ok: false, message: result.error.message }
      return result.value === preset
        ? { ok: true }
        : { ok: false, message: `the session kept ${result.value}` }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  }

  const createEntry = (sessionId: string): NoticeEntry => {
    if (scope.sessions.subagentAddress(sessionId) !== undefined) return quietEntry
    const directory = scope.modelDirectories.directoryFor(sessionId)
    const facts = deriveStore(
      [scope.sessions.list, roster.store, directory.store] as const,
      ([list, rosterState, directoryState]) =>
        factsOf(list.byId[sessionId], rosterState, directoryState),
    )
    const guard = createSessionGuard({
      facts,
      policy: policy.store,
      selectPreset: (preset) => selectPreset(sessionId, preset),
      report,
    })
    const view = deriveStore([guard.notice, roster.store] as const, ([notice, rosterState]) =>
      rosterState.status === "ready" ? viewOf(notice, rosterState.presets) : NO_VIEW,
    )
    return {
      hooks: { freehandModelNotice: view },
      presetName: name,
      connect: () => {
        const stop = guard.connect()
        directory.load().catch((error: unknown) => {
          report(`freehand: could not load the models: ${String(error)}`)
        })
        return stop
      },
      close: guard.close,
    }
  }

  const entryFor = (sessionId: string): NoticeEntry => {
    const existing = entries.get(sessionId)
    if (existing !== undefined) return existing
    const entry = createEntry(sessionId)
    entries.set(sessionId, entry)
    return entry
  }

  scope.effect(
    () =>
      scope.slots.inject(NOTICE_SLOT, () =>
        scope.slots.register(
          {
            name: NOTICE_SLOT,
            id: NOTICE_ID,
            order: NOTICE_ORDER,
            locale: NAMESPACE,
            inject: entryFor,
          },
          ModelNotice as ComponentType<never>,
        ),
      ),
    "freehand: model notice",
  )
}
