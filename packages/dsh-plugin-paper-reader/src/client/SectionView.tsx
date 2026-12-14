import type { PaperReference, PaperSection } from "../shared/model"
import { type ConsultQuote, sentenceQuote } from "./consult"
import { FigureView } from "./FigureView"
import { SentencePair } from "./SentencePair"
import type { PlayerPosition } from "./state/player"
import type { SentenceViewMode } from "./state/preferences"
import type { Translate } from "./types"

export function SectionView(props: {
  readonly section: PaperSection
  readonly references: readonly PaperReference[]
  readonly view: SentenceViewMode
  readonly t: Translate
  readonly position?: PlayerPosition | null
  readonly onPlay?: (sentenceId: string) => void
  readonly onConsult?: (quote: ConsultQuote) => void
  readonly loadFigure?: (figureId: string) => Promise<string>
}) {
  const { section, references, view, t } = props
  const byId = new Map(references.map((reference) => [reference.id, reference]))
  const sectionLabel = t("sectionTitle", {
    bucket: t(`section.${section.bucket}`),
    heading: section.originalHeading,
  })
  const onConsult = props.onConsult
  return (
    <section className="pr-section" aria-labelledby={`pr-heading-${section.id}`}>
      <header className="pr-section-heading">
        <h2 id={`pr-heading-${section.id}`}>
          {t("sectionTitle", {
            bucket: t(`section.${section.bucket}`),
            heading: section.originalHeading,
          })}
        </h2>
        {onConsult !== undefined && (
          <button
            type="button"
            className="pr-secondary pr-section-consult"
            onClick={() =>
              onConsult({
                kind: "section",
                text: "",
                translation: null,
                sentence: null,
                sectionId: section.id,
                sectionLabel,
              })
            }
          >
            💬 {t("consultSection")}
          </button>
        )}
      </header>
      {section.blocks.length === 0 && section.referenceIds.length === 0 && (
        <p className="pr-muted">{t("noSection")}</p>
      )}
      {section.blocks.map((block) => {
        if (block.kind === "sentence") {
          return (
            <SentencePair
              key={block.id}
              block={block}
              view={view}
              t={t}
              playing={props.position?.sentenceId === block.id ? props.position.lang : null}
              onPlay={props.onPlay}
              onConsult={
                onConsult === undefined
                  ? undefined
                  : () => onConsult(sentenceQuote(block, section, sectionLabel))
              }
            />
          )
        }
        if (block.kind === "figure") {
          return <FigureView key={block.id} block={block} load={props.loadFigure} t={t} />
        }
        return (
          <figure className={`pr-original-block pr-${block.kind}`} key={block.id}>
            <figcaption>{t(block.kind)}</figcaption>
            <pre
              data-language={block.kind === "code" ? (block.language ?? undefined) : block.format}
            >
              <code>{block.text}</code>
            </pre>
          </figure>
        )
      })}
      {section.referenceIds.length > 0 && (
        <div className="pr-references">
          <p className="pr-muted">{t("referencesOriginal")}</p>
          <ol>
            {section.referenceIds.map((id) => {
              const reference = byId.get(id)
              if (reference === undefined) return null
              return (
                <li key={id} data-reference-id={id}>
                  {reference.label !== null && (
                    <span className="pr-reference-label">{reference.label} </span>
                  )}
                  <span>{reference.text}</span>
                  {reference.url !== null && (
                    <a href={reference.url} target="_blank" rel="noreferrer">
                      {" "}
                      {reference.url}
                    </a>
                  )}
                </li>
              )
            })}
          </ol>
        </div>
      )}
    </section>
  )
}
