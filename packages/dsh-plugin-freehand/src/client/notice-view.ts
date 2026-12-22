import type { PresetDisplaySource } from "@deepseek-ai/dsh-agent-preset-registry/types"
import type { Notice, SessionFacts } from "../core/model-notice"
import type { ModelRoute } from "../core/types"
import type { PresetName } from "./preset-label"
import type { PresetRow, RosterState } from "./roster-source"
import type { Translate } from "./types"

export interface SessionRow {
  readonly blank: boolean
  readonly projectionValues?: { readonly agentPreset?: unknown }
}

export interface DirectoryState {
  readonly current: ModelRoute | null
}

export type NoticeView =
  | { readonly kind: "none" }
  | {
      readonly kind: "switched"
      readonly preset: PresetDisplaySource
      readonly target: PresetDisplaySource
    }
  | {
      readonly kind: "warning"
      readonly preset: PresetDisplaySource
    }

const NO_VIEW: NoticeView = { kind: "none" }

export function factsOf(
  row: SessionRow | undefined,
  roster: RosterState,
  directory: DirectoryState,
): SessionFacts | null {
  const preset = row?.projectionValues?.agentPreset
  if (row === undefined || typeof preset !== "string" || roster.status !== "ready") return null
  const defaultRow = roster.presets.find((entry) => entry.isDefault)
  if (defaultRow === undefined || directory.current === null) return null
  const { provider, model } = directory.current
  return { blank: row.blank, preset, defaultPreset: defaultRow.id, model: { provider, model } }
}

export function viewOf(notice: Notice, presets: readonly PresetRow[]): NoticeView {
  switch (notice.kind) {
    case "none":
      return NO_VIEW
    case "switched":
      return {
        kind: "switched",
        preset: presetRef(presets, notice.from),
        target: presetRef(presets, notice.to),
      }
    case "warning":
      return { kind: "warning", preset: presetRef(presets, notice.preset) }
  }
}

export function noticeText(view: NoticeView, t: Translate, name: PresetName): string | null {
  switch (view.kind) {
    case "none":
      return null
    case "switched":
      return t("notice.switched", { preset: name(view.preset), target: name(view.target) })
    case "warning":
      return t("notice.warning", { preset: name(view.preset) })
  }
}

function presetRef(presets: readonly PresetRow[], id: string): PresetDisplaySource {
  const name = presets.find((entry) => entry.id === id)?.name
  return name === undefined ? { id } : { id, name }
}
