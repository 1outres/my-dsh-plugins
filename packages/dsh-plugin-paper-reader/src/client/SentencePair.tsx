import type { AudioLang } from "../shared/audio"
import type { SentenceBlock } from "../shared/model"
import type { SentenceViewMode } from "./state/preferences"
import type { Translate } from "./types"

export function SentencePair(props: {
  readonly block: SentenceBlock
  readonly view: SentenceViewMode
  readonly t: Translate
  readonly playing?: AudioLang | null
  readonly onPlay?: (sentenceId: string) => void
  readonly onConsult?: () => void
}) {
  const { block, view, t, playing } = props
  return (
    <article
      className="pr-sentence"
      data-sentence-id={block.id}
      data-role={block.role}
      data-playing={playing ?? undefined}
    >
      {props.onPlay !== undefined && (
        <button
          type="button"
          className="pr-sentence-play"
          aria-label={t("audioPlayFrom")}
          title={t("audioPlayFrom")}
          onClick={() => props.onPlay?.(block.id)}
        >
          ▶
        </button>
      )}
      {props.onConsult !== undefined && (
        <button
          type="button"
          className="pr-sentence-consult"
          aria-label={t("consultSentence")}
          title={t("consultSentence")}
          onClick={props.onConsult}
        >
          💬
        </button>
      )}
      {view !== "japanese" && <p className="pr-english">{block.en}</p>}
      {view !== "english" &&
        (block.ja === null ? (
          <p className="pr-japanese pr-pending" data-translation-pending="">
            {t("translationPending")}
          </p>
        ) : (
          <p className="pr-japanese">{block.ja}</p>
        ))}
    </article>
  )
}
