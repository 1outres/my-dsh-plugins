import type { PreferencesStore, SentenceViewMode } from "./state/preferences"
import type { Translate } from "./types"

const modes: readonly { readonly id: SentenceViewMode; readonly key: string }[] = [
  { id: "bilingual", key: "bilingual" },
  { id: "english", key: "englishOnly" },
  { id: "japanese", key: "japaneseOnly" },
]

export function ViewToggle(props: {
  readonly preferences: PreferencesStore
  readonly value: SentenceViewMode
  readonly t: Translate
}) {
  return (
    <fieldset className="pr-view-toggle" aria-label={props.t("viewMode")}>
      {modes.map((mode) => (
        <button
          type="button"
          className="pr-segment"
          key={mode.id}
          aria-pressed={props.value === mode.id}
          onClick={() => props.preferences.setView(mode.id)}
        >
          {props.t(mode.key)}
        </button>
      ))}
    </fieldset>
  )
}
