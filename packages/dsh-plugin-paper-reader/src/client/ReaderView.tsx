import { useEffect, useMemo, useRef, useState } from "react"
import {
  type PaperDetail,
  type PaperSection,
  type PaperSectionToc,
  SECTION_BUCKETS,
  type SectionBucket,
  type SectionId,
} from "../shared/model"
import type { ConsultQuote } from "./consult"
import { SectionView } from "./SectionView"
import type { PlayerPosition } from "./state/player"
import type { SentenceViewMode } from "./state/preferences"
import type { SectionState, SectionStore } from "./state/section"
import type { Translate } from "./types"

const bucketOrder = new Map<SectionBucket, number>(
  SECTION_BUCKETS.map((bucket, index) => [bucket, index]),
)

export function orderedSections(sections: readonly PaperSectionToc[]): readonly PaperSectionToc[] {
  return [...sections].sort(
    (a, b) =>
      (bucketOrder.get(a.bucket) ?? 0) - (bucketOrder.get(b.bucket) ?? 0) ||
      a.sourceOrder - b.sourceOrder,
  )
}

export function translationStatusKey(status: PaperDetail["translation"]["status"]): string {
  switch (status) {
    case "queued":
    case "idle":
      return "translationQueued"
    case "running":
      return "translationRunning"
    case "complete":
      return "translationComplete"
    case "error":
      return "translationFailed"
  }
}

export function sectionCounts(
  toc: PaperSectionToc,
  loaded: PaperSection | null | undefined,
): { readonly translated: number; readonly total: number } {
  if (loaded === null || loaded === undefined) {
    return { translated: toc.translatedCount, total: toc.sentenceCount }
  }
  let total = 0
  let translated = 0
  for (const block of loaded.blocks) {
    if (block.kind !== "sentence") continue
    total += 1
    if (block.ja !== null) translated += 1
  }
  return { translated, total }
}

export function TranslationStatus(props: {
  readonly translation: PaperDetail["translation"]
  readonly onRetry: () => void
  readonly t: Translate
}) {
  const { translation, t } = props
  const percent =
    translation.total > 0 ? Math.round((translation.completed / translation.total) * 100) : 0
  return (
    <div className="pr-translation" data-status={translation.status}>
      <div className="pr-translation-text">
        <span>
          {translation.status === "running" &&
          translation.nextRetryAt !== null &&
          translation.attempt > 1
            ? t("translationRetrying", { attempt: translation.attempt })
            : t(translationStatusKey(translation.status), { message: translation.error ?? "" })}
        </span>
        <span className="pr-muted">
          {t("translationProgress", {
            completed: translation.completed,
            total: translation.total,
          })}
        </span>
      </div>
      <progress
        className="pr-progress"
        max={Math.max(1, translation.total)}
        value={translation.completed}
        aria-label={t("translationProgress", {
          completed: translation.completed,
          total: translation.total,
        })}
        data-percent={percent}
      />
      {translation.status === "error" && (
        <button type="button" className="pr-secondary" onClick={props.onRetry}>
          {t("retryTranslation")}
        </button>
      )}
    </div>
  )
}

export function ReaderView(props: {
  readonly detail: PaperDetail
  readonly sections: SectionStore
  readonly sectionState: SectionState
  readonly view: SentenceViewMode
  readonly t: Translate
  readonly position?: PlayerPosition | null
  readonly onPlay?: (sentenceId: string) => void
  readonly onConsult?: (quote: ConsultQuote) => void
  readonly loadFigure?: (figureId: string) => Promise<string>
}) {
  const { detail, sections, sectionState, t, position } = props
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const [selected, setSelected] = useState<{ text: string; sentenceId: string | null } | null>(null)
  // Text selected inside the body offers "ask about the selection".
  useEffect(() => {
    const update = (): void => {
      const selection = document.getSelection()
      const text = selection?.toString().trim() ?? ""
      const anchor = selection?.anchorNode ?? null
      if (text === "" || anchor === null || bodyRef.current?.contains(anchor) !== true) {
        setSelected(null)
        return
      }
      const element = anchor instanceof Element ? anchor : anchor.parentElement
      const sentence = element?.closest("[data-sentence-id]")
      setSelected({
        text: text.slice(0, 4000),
        sentenceId: sentence?.getAttribute("data-sentence-id") ?? null,
      })
    }
    document.addEventListener("selectionchange", update)
    return () => document.removeEventListener("selectionchange", update)
  }, [])
  const paperId = detail.summary.id
  const ordered = useMemo(() => orderedSections(detail.sections), [detail.sections])
  const [activeId, setActiveId] = useState<SectionId | null>(null)
  const foundIndex = ordered.findIndex((section) => section.id === activeId)
  const activeIndex = Math.max(foundIndex, 0)
  const active = ordered[activeIndex]
  const previous = ordered[activeIndex - 1]
  const next = ordered[activeIndex + 1]
  useEffect(() => {
    if (active === undefined) return
    sections.ensure(paperId, active.id)
    if (previous !== undefined) sections.ensure(paperId, previous.id)
    if (next !== undefined) sections.ensure(paperId, next.id)
  }, [active, previous, next, paperId, sections])
  // Follow the read-aloud position: show its section and keep its sentence in view.
  const followSection = position?.sectionId
  useEffect(() => {
    if (followSection !== undefined) setActiveId(followSection)
  }, [followSection])
  const entryForScroll = active === undefined ? undefined : sectionState[active.id]
  useEffect(() => {
    // Wait until the section that holds the sentence has loaded.
    if (position == null || entryForScroll?.section == null) return
    const element = bodyRef.current?.querySelector(
      `[data-sentence-id="${CSS.escape(position.sentenceId)}"]`,
    )
    element?.scrollIntoView({ block: "center", behavior: "smooth" })
  }, [position, entryForScroll])
  if (active === undefined) return <p className="pr-muted pr-empty">{t("noSection")}</p>
  const entry = sectionState[active.id]
  const loaded = entry?.paperId === paperId ? entry.section : null
  return (
    <div className="pr-reader-layout">
      <nav className="pr-toc" aria-label={t("contents")}>
        <h2 className="pr-toc-title">{t("contents")}</h2>
        <ol>
          {ordered.map((section) => {
            const cached = sectionState[section.id]
            const counts = sectionCounts(
              section,
              cached?.paperId === paperId ? cached.section : null,
            )
            return (
              <li key={section.id} data-bucket={section.bucket}>
                <button
                  type="button"
                  className="pr-toc-item"
                  aria-current={section.id === active.id ? "location" : undefined}
                  onClick={() => setActiveId(section.id)}
                >
                  <span className="pr-toc-bucket">{t(`section.${section.bucket}`)}</span>
                  <span className="pr-toc-heading" title={section.originalHeading}>
                    {t("originalHeading", { heading: section.originalHeading })}
                  </span>
                  {counts.total > 0 && (
                    <span className="pr-toc-count">
                      {counts.translated}/{counts.total}
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ol>
      </nav>
      <div className="pr-body" ref={bodyRef}>
        {entry?.status === "error" && (
          <div className="pr-notice pr-notice-error" role="alert">
            <span>{entry.error?.message}</span>
            <button
              type="button"
              className="pr-secondary"
              onClick={() => sections.ensure(paperId, active.id, true)}
            >
              {t("retry")}
            </button>
          </div>
        )}
        {loaded !== null && loaded !== undefined ? (
          <SectionView
            section={loaded}
            references={detail.references}
            view={props.view}
            t={t}
            position={position}
            onPlay={props.onPlay}
            onConsult={props.onConsult}
            loadFigure={props.loadFigure}
          />
        ) : (
          <p className="pr-muted pr-empty" aria-busy="true">
            {t("loading")}
          </p>
        )}
        {selected !== null && props.onConsult !== undefined && loaded != null && (
          <button
            type="button"
            className="pr-primary pr-selection-consult"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              const block = loaded.blocks.find(
                (candidate) =>
                  candidate.kind === "sentence" && candidate.id === selected.sentenceId,
              )
              const sentence = block?.kind === "sentence" ? block : undefined
              props.onConsult?.({
                kind: "selection",
                text: selected.text,
                translation: sentence?.ja ?? null,
                sentence: sentence?.en ?? null,
                sectionId: loaded.id,
                sectionLabel: t("sectionTitle", {
                  bucket: t(`section.${loaded.bucket}`),
                  heading: loaded.originalHeading,
                }),
              })
              document.getSelection()?.removeAllRanges()
              setSelected(null)
            }}
          >
            💬 {t("consultSelection")}
          </button>
        )}
        <footer className="pr-section-navigation">
          <button
            type="button"
            className="pr-secondary"
            disabled={previous === undefined}
            onClick={() => previous !== undefined && setActiveId(previous.id)}
          >
            {t("previousSection")}
          </button>
          <button
            type="button"
            className="pr-secondary"
            disabled={next === undefined}
            onClick={() => next !== undefined && setActiveId(next.id)}
          >
            {t("nextSection")}
          </button>
        </footer>
      </div>
    </div>
  )
}
