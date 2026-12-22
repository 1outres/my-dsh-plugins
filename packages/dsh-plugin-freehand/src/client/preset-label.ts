import type {
  BuiltInPresetCopyKey,
  PresetDisplaySource,
} from "@deepseek-ai/dsh-agent-preset-registry/types"

export const PRESET_LOCALE = "settings.agentPreset"

export type PresetName = (preset: PresetDisplaySource) => string

const BUILT_IN_NAMES: Readonly<Partial<Record<string, BuiltInPresetCopyKey>>> = {
  standard: "presetStandardName",
  chat: "presetChatName",
  ptc: "presetPtcName",
  minimal: "presetMinimalName",
  cordis: "presetCordisName",
}

export function presetName(preset: PresetDisplaySource, t: (key: string) => string): string {
  if (preset.name !== undefined) return preset.name
  const key = BUILT_IN_NAMES[preset.id]
  return key === undefined ? preset.id : t(key)
}
