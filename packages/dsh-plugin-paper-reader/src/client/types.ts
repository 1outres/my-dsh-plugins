import type { ComponentType } from "react"
import type {
  AudioClip,
  AudioDetail,
  AudioLang,
  AudioOrder,
  AudioProgress,
  Mp3Export,
  TtsHealth,
} from "../shared/audio"
import type { ConsultTarget } from "../shared/consult"
import type {
  FigureImage,
  LibrarySnapshot,
  MarkdownExport,
  OpenPaperInput,
  PaperCandidate,
  PaperDetail,
  PaperId,
  PaperMemo,
  PaperReaderError,
  PaperReaderOutcome,
  PaperSection,
  PaperSummary,
  PaperWatchFrame,
  PdfUploadInput,
  SectionId,
  SentenceId,
  TimerAction,
  TimerWatchFrame,
  TranslationProgress,
} from "../shared/model"

export type Translate = (key: string, params?: Record<string, unknown>) => string

export interface RemoteFailure {
  readonly code: string
  readonly message: string
}

export type RemoteResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: RemoteFailure }

export interface RemoteStreamHandle<T> extends AsyncIterable<T> {
  dispose(): void
}

/** Structural browser face produced by Typert; no Harness Client runtime import is needed. */
export interface PaperReaderRemote {
  library(): Promise<RemoteResult<PaperReaderOutcome<LibrarySnapshot>>>
  paper(paperId: PaperId): Promise<RemoteResult<PaperReaderOutcome<PaperDetail>>>
  section(
    paperId: PaperId,
    sectionId: SectionId,
  ): Promise<RemoteResult<PaperReaderOutcome<PaperSection>>>
  watchLibrary(signal?: AbortSignal): RemoteStreamHandle<PaperReaderOutcome<LibrarySnapshot>>
  watchPaper(
    paperId: PaperId,
    signal?: AbortSignal,
  ): RemoteStreamHandle<PaperReaderOutcome<PaperWatchFrame>>
  open(input: OpenPaperInput): Promise<RemoteResult<PaperReaderOutcome<PaperSummary>>>
  uploadPdf(input: PdfUploadInput): Promise<RemoteResult<PaperReaderOutcome<PaperSummary>>>
  search(
    query: string,
    limit?: number,
  ): Promise<RemoteResult<PaperReaderOutcome<readonly PaperCandidate[]>>>
  retryTranslation(paperId: PaperId): Promise<RemoteResult<PaperReaderOutcome<TranslationProgress>>>
  saveMemo(
    paperId: PaperId,
    baseRevision: number,
    memo: PaperMemo,
  ): Promise<RemoteResult<PaperReaderOutcome<PaperMemo>>>
  updateTimer(
    paperId: PaperId,
    action: TimerAction,
  ): Promise<RemoteResult<PaperReaderOutcome<TimerWatchFrame>>>
  exportMarkdown(paperId: PaperId): Promise<RemoteResult<PaperReaderOutcome<MarkdownExport>>>
  audio(paperId: PaperId): Promise<RemoteResult<PaperReaderOutcome<AudioDetail>>>
  watchAudio(
    paperId: PaperId,
    signal?: AbortSignal,
  ): RemoteStreamHandle<PaperReaderOutcome<AudioDetail>>
  generateAudio(paperId: PaperId): Promise<RemoteResult<PaperReaderOutcome<AudioProgress>>>
  cancelAudio(paperId: PaperId): Promise<RemoteResult<PaperReaderOutcome<AudioProgress>>>
  audioClip(
    paperId: PaperId,
    sentenceId: SentenceId,
    lang: AudioLang,
  ): Promise<RemoteResult<PaperReaderOutcome<AudioClip>>>
  exportMp3(
    paperId: PaperId,
    order: AudioOrder,
  ): Promise<RemoteResult<PaperReaderOutcome<Mp3Export>>>
  ttsHealth(): Promise<RemoteResult<PaperReaderOutcome<TtsHealth>>>
  consultTarget(paperId: PaperId): Promise<RemoteResult<PaperReaderOutcome<ConsultTarget>>>
  reextract(paperId: PaperId): Promise<RemoteResult<PaperReaderOutcome<PaperSummary>>>
  figureImage(
    paperId: PaperId,
    figureId: string,
  ): Promise<RemoteResult<PaperReaderOutcome<FigureImage>>>
  setConsultSession(
    paperId: PaperId,
    sessionId: string,
  ): Promise<RemoteResult<PaperReaderOutcome<ConsultTarget>>>
}

export interface RemoteService {
  $mount(contribution: unknown): Promise<() => Promise<void>>
}

export interface LayoutService {
  selectPanel(panelId: string | null): void
}

export interface SlotRegistration {
  readonly name: string
  readonly key?: string
  readonly id?: string
  readonly order?: number
  readonly label?: string | (() => string)
  readonly locale?: string
  readonly inject?: () => object
}

export interface SlotsService {
  inject(key: string, register: () => () => void): () => void
  // biome-ignore lint/suspicious/noExplicitAny: slot owner props are supplied by DSH
  register(options: SlotRegistration, component: ComponentType<any>): () => void
}

export interface LocaleSnapshot {
  readonly active: string
}

export interface LocaleService {
  getSnapshot(): LocaleSnapshot
  subscribe(listener: () => void): () => void
  register(namespace: string, dicts: Record<string, Record<string, string>>): () => void
  bind(namespace: string): Translate
}

export interface ClientContext {
  effect(effect: () => (() => void) | undefined, label?: string): void
  get(name: string): unknown
  slots: SlotsService
  locale: LocaleService
  remote: RemoteService
  layout: LayoutService
}

export interface ToolTextBlock {
  readonly type: "text"
  readonly text: string
}

export interface ToolResultBlock {
  readonly kind: "tool-result"
  readonly content: readonly (ToolTextBlock | { readonly type: string })[]
  readonly isError: boolean
  readonly error?: { readonly reason?: string }
}

export interface PaperReaderToolProps {
  readonly phase: "preparing" | "start" | "result"
  readonly block: object
  readonly t: Translate
  readonly selectPaper: (paperId: PaperId) => void
  readonly openPanel: () => void
}

export type ClientError = PaperReaderError | RemoteFailure

/** A business outcome whose failure may also be a transport failure from the bridge. */
export type ClientOutcome<T> =
  | { readonly status: "ok"; readonly value: T }
  | { readonly status: "error"; readonly error: ClientError }
