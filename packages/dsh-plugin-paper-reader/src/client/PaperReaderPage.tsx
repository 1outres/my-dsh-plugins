import { useCallback, useEffect, useMemo, useState } from "react"
import type { PaperDetail, PaperId } from "../shared/model"
import { AudioPlayer, type PlayRequest } from "./AudioPlayer"
import type { PaperReaderBridge } from "./bridge"
import { ConsultDialog } from "./ConsultDialog"
import type { ConsultQuote } from "./consult"
import { useStore } from "./hooks"
import { LibraryView } from "./LibraryView"
import { MemoPanel } from "./MemoPanel"
import { OpenPaperForm } from "./OpenPaperForm"
import { ReaderView, TranslationStatus } from "./ReaderView"
import type { ClockStore } from "./state/clock"
import type { LibraryStore } from "./state/library"
import type { MemoDraftStore } from "./state/memo"
import type { PaperStore } from "./state/paper"
import type { PlayerPosition } from "./state/player"
import type { PreferencesStore } from "./state/preferences"
import type { SectionStore } from "./state/section"
import type { SelectionStore } from "./state/selection"
import type { SnapshotStore } from "./state/store"
import { TimerView } from "./TimerView"
import type { Translate } from "./types"
import { ViewToggle } from "./ViewToggle"

export interface PaperReaderPageInjected {
  readonly bridge: PaperReaderBridge
  readonly library: LibraryStore
  readonly selection: SelectionStore
  readonly paper: PaperStore
  readonly sections: SectionStore
  readonly memo: MemoDraftStore
  readonly clock: ClockStore
  readonly preferences: PreferencesStore
  readonly locale: SnapshotStore<string>
  readonly t: Translate
  /** Sends a consultation and opens its Session; absent when the Session services are unavailable. */
  readonly consult?: (
    input: { paperId: string; title: string; quote: ConsultQuote; question: string },
    mode: "send" | "draft",
  ) => Promise<void>
  /** Opens (creating when needed) the paper's consultation Session without writing to it. */
  readonly openConsult?: (paperId: string) => Promise<void>
}

type PageNotice =
  | { readonly kind: "success"; readonly text: string }
  | { readonly kind: "error"; readonly text: string }

export function paperAuthors(detail: PaperDetail, t: Translate): string {
  const { authors, year } = detail.summary
  const names = authors.length > 0 ? authors.join(", ") : t("authorsUnavailable")
  return year === null ? names : `${names} · ${year}`
}

export function PaperReaderPage(face: PaperReaderPageInjected) {
  const { bridge, t } = face
  useStore(face.locale)
  const library = useStore(face.library)
  const selected = useStore(face.selection)
  const paper = useStore(face.paper)
  const sectionState = useStore(face.sections)
  const memoState = useStore(face.memo)
  const preferences = useStore(face.preferences)
  const [showLibrary, setShowLibrary] = useState(selected === null)
  const [notice, setNotice] = useState<PageNotice | null>(null)
  const [exporting, setExporting] = useState(false)
  const [position, setPosition] = useState<PlayerPosition | null>(null)
  const [playRequest, setPlayRequest] = useState<PlayRequest | null>(null)
  const [consultQuote, setConsultQuote] = useState<ConsultQuote | null>(null)
  const [rereading, setRereading] = useState(false)
  const figurePaperId = paper.detail?.summary.id ?? null
  // Figure images as object URLs, one load per figure while the paper is open.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new cache for each opened paper
  const figureCache = useMemo(() => new Map<string, Promise<string>>(), [figurePaperId])
  useEffect(
    () => () => {
      for (const pending of figureCache.values()) {
        void pending.then(
          (url) => URL.revokeObjectURL(url),
          () => undefined,
        )
      }
    },
    [figureCache],
  )
  const loadFigure = useCallback(
    (figureId: string): Promise<string> => {
      const cached = figureCache.get(figureId)
      if (cached !== undefined) return cached
      if (figurePaperId === null) return Promise.reject(new Error("No paper is open."))
      const pending = bridge.figureImage(figurePaperId, figureId).then((result) => {
        if (result.status === "error") throw new Error(result.error.message)
        const binary = atob(result.value.dataBase64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        return URL.createObjectURL(new Blob([bytes], { type: result.value.mime }))
      })
      pending.catch(() => figureCache.delete(figureId))
      figureCache.set(figureId, pending)
      return pending
    },
    [bridge, figureCache, figurePaperId],
  )
  const playFrom = useCallback(
    (sentenceId: string) =>
      setPlayRequest((previous) => ({ sentenceId, seq: (previous?.seq ?? 0) + 1 })),
    [],
  )
  const showNotice = useCallback(
    (kind: "success" | "error", text: string) => setNotice({ kind, text }),
    [],
  )

  useEffect(() => {
    if (selected !== null) setShowLibrary(false)
  }, [selected])

  useEffect(() => {
    face.library.start()
    return () => face.library.dispose()
  }, [face.library])

  const select = (paperId: PaperId): void => {
    face.selection.select(paperId)
    setShowLibrary(false)
    setNotice(null)
  }

  const exportMarkdown = async (paperId: PaperId): Promise<void> => {
    setExporting(true)
    setNotice(null)
    await face.memo.flush()
    const result = await bridge.exportMarkdown(paperId)
    setExporting(false)
    setNotice(
      result.status === "ok"
        ? { kind: "success", text: t("exportSucceeded", { path: result.value.path }) }
        : { kind: "error", text: t("exportFailed", { message: result.error.message }) },
    )
  }

  const retryTranslation = async (paperId: PaperId): Promise<void> => {
    const result = await bridge.retryTranslation(paperId)
    if (result.status === "error") {
      setNotice({ kind: "error", text: t("actionFailed", { message: result.error.message }) })
    }
  }

  const detail = paper.detail !== null && paper.paperId === selected ? paper.detail : null
  const libraryOpen = showLibrary || selected === null
  const memoOpen = preferences.memoOpen && detail !== null && !libraryOpen

  return (
    <div className="pr-page" data-memo-open={memoOpen ? "" : undefined}>
      <header className="pr-header">
        <div className="pr-header-title">
          <h1 className="pr-title" title={detail?.summary.title}>
            {libraryOpen
              ? t("panel")
              : detail !== null
                ? detail.summary.title || t("untitled")
                : t("panel")}
          </h1>
          {!libraryOpen && detail !== null && (
            <p className="pr-subtitle">{paperAuthors(detail, t)}</p>
          )}
        </div>
        <div className="pr-header-actions">
          {libraryOpen ? (
            selected !== null && (
              <button type="button" className="pr-secondary" onClick={() => setShowLibrary(false)}>
                {t("backToReader")}
              </button>
            )
          ) : (
            <>
              <button type="button" className="pr-secondary" onClick={() => setShowLibrary(true)}>
                {t("showLibrary")}
              </button>
              {detail !== null && (
                <>
                  <ViewToggle preferences={face.preferences} value={preferences.view} t={t} />
                  <button
                    type="button"
                    className="pr-secondary"
                    disabled={exporting}
                    onClick={() => void exportMarkdown(detail.summary.id)}
                  >
                    {exporting ? t("exporting") : t("exportMarkdown")}
                  </button>
                  <button
                    type="button"
                    className="pr-secondary"
                    title={t("reextractHint")}
                    disabled={rereading}
                    onClick={() => {
                      if (!window.confirm(t("reextractConfirm"))) return
                      setRereading(true)
                      setNotice(null)
                      void bridge.reextract(detail.summary.id).then((result) => {
                        setRereading(false)
                        setNotice(
                          result.status === "ok"
                            ? { kind: "success", text: t("reextractStarted") }
                            : {
                                kind: "error",
                                text: t("actionFailed", { message: result.error.message }),
                              },
                        )
                      })
                    }}
                  >
                    {rereading ? t("loading") : t("reextract")}
                  </button>
                  {face.openConsult !== undefined && (
                    <button
                      type="button"
                      className="pr-secondary"
                      title={t("consultOpenHint")}
                      onClick={() => {
                        setNotice(null)
                        face.openConsult?.(detail.summary.id).catch((error: unknown) =>
                          setNotice({
                            kind: "error",
                            text: t("consultFailed", {
                              message: error instanceof Error ? error.message : String(error),
                            }),
                          }),
                        )
                      }}
                    >
                      💬 {t("consultOpen")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="pr-secondary"
                    aria-pressed={memoOpen}
                    onClick={() => face.preferences.setMemoOpen(!preferences.memoOpen)}
                  >
                    {t("memo")}
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </header>
      {notice !== null && (
        <div
          className={`pr-notice ${notice.kind === "error" ? "pr-notice-error" : "pr-notice-success"}`}
          role={notice.kind === "error" ? "alert" : "status"}
        >
          <span>{notice.text}</span>
          <button type="button" className="pr-text-button" onClick={() => setNotice(null)}>
            {t("dismiss")}
          </button>
        </div>
      )}
      {libraryOpen ? (
        <div className="pr-library-layout">
          <OpenPaperForm bridge={bridge} onOpened={select} t={t} />
          {library.error !== null && (
            <p className="pr-notice pr-notice-error" role="alert">
              {t("libraryError", { message: library.error.message })}
            </p>
          )}
          {library.loading ? (
            <p className="pr-muted pr-empty" aria-busy="true">
              {t("loading")}
            </p>
          ) : (
            <LibraryView papers={library.papers} selectedId={selected} onSelect={select} t={t} />
          )}
        </div>
      ) : detail === null ? (
        <div className="pr-empty-state">
          {paper.error !== null ? (
            <>
              <p className="pr-notice pr-notice-error" role="alert">
                {t("paperError", { message: paper.error.message })}
              </p>
              <button type="button" className="pr-secondary" onClick={() => setShowLibrary(true)}>
                {t("showLibrary")}
              </button>
            </>
          ) : (
            <p className="pr-muted" aria-busy="true">
              {t("loading")}
            </p>
          )}
        </div>
      ) : (
        <div className="pr-workspace">
          <div className="pr-reader-column">
            <div className="pr-status-bar">
              <TranslationStatus
                translation={detail.translation}
                onRetry={() => void retryTranslation(detail.summary.id)}
                t={t}
              />
              <TimerView
                paperId={detail.summary.id}
                timer={detail.timer}
                clock={face.clock}
                bridge={bridge}
                onFrame={(frame) => face.paper.applyFrame(frame)}
                onError={(message) =>
                  setNotice({ kind: "error", text: t("actionFailed", { message }) })
                }
                onOpenMemo={() => face.preferences.focusMemo()}
                t={t}
              />
            </div>
            <AudioPlayer
              key={`audio-${detail.summary.id}`}
              bridge={bridge}
              paperId={detail.summary.id}
              view={preferences.view}
              request={playRequest}
              onPosition={setPosition}
              onNotice={showNotice}
              t={t}
            />
            <ReaderView
              key={detail.summary.id}
              detail={detail}
              sections={face.sections}
              sectionState={sectionState}
              view={preferences.view}
              t={t}
              position={position}
              onPlay={playFrom}
              onConsult={face.consult === undefined ? undefined : setConsultQuote}
              loadFigure={loadFigure}
            />
            {consultQuote !== null && face.consult !== undefined && (
              <ConsultDialog
                quote={consultQuote}
                t={t}
                onClose={() => setConsultQuote(null)}
                onSend={async (question, mode) => {
                  await face.consult?.(
                    {
                      paperId: detail.summary.id,
                      title: detail.summary.title,
                      quote: consultQuote,
                      question,
                    },
                    mode,
                  )
                  setConsultQuote(null)
                }}
              />
            )}
          </div>
          <MemoPanel
            store={face.memo}
            state={memoState}
            references={detail.references}
            open={memoOpen}
            focusSeq={preferences.memoFocusSeq}
            onClose={() => face.preferences.setMemoOpen(false)}
            t={t}
          />
        </div>
      )}
    </div>
  )
}
