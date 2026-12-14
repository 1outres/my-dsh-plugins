import type {
  AudioClip,
  AudioDetail,
  AudioLang,
  AudioOrder,
  AudioProgress,
  Mp3Export,
  TtsHealth,
} from "./audio"
import type { ConsultTarget } from "./consult"
import type {
  FigureImage,
  LibrarySnapshot,
  MarkdownExport,
  OpenPaperInput,
  PaperCandidate,
  PaperDetail,
  PaperId,
  PaperMemo,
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
} from "./model"

export const PAPER_READER_PACKAGE = "@loutres/dsh-plugin-paper-reader"
export const PAPER_READER_NAMESPACE = "paper-reader"
export const PAPER_READER_SERVICE = "paperReader"
export const PAPER_READER_PANEL_ID = "paper-reader"
export const PAPER_READER_OPEN_SCHEME = "paper-reader://open/"

/** Internal Host pub/sub channels, not Cordis Events and not Session events. */
export const PAPER_READER_EVENTS = {
  libraryChanged: "paper-reader/library-changed",
  paperChanged: "paper-reader/paper-changed",
  timerExpired: "paper-reader/timer-expired",
} as const

export interface PaperReaderRemoteApi {
  library(): Promise<PaperReaderOutcome<LibrarySnapshot>>
  paper(paperId: PaperId): Promise<PaperReaderOutcome<PaperDetail>>
  section(paperId: PaperId, sectionId: SectionId): Promise<PaperReaderOutcome<PaperSection>>
  watchLibrary(signal?: AbortSignal): AsyncIterable<PaperReaderOutcome<LibrarySnapshot>>
  watchPaper(
    paperId: PaperId,
    signal?: AbortSignal,
  ): AsyncIterable<PaperReaderOutcome<PaperWatchFrame>>
  open(input: OpenPaperInput): Promise<PaperReaderOutcome<PaperSummary>>
  uploadPdf(input: PdfUploadInput): Promise<PaperReaderOutcome<PaperSummary>>
  search(query: string, limit?: number): Promise<PaperReaderOutcome<readonly PaperCandidate[]>>
  retryTranslation(paperId: PaperId): Promise<PaperReaderOutcome<TranslationProgress>>
  saveMemo(
    paperId: PaperId,
    baseRevision: number,
    memo: PaperMemo,
  ): Promise<PaperReaderOutcome<PaperMemo>>
  updateTimer(paperId: PaperId, action: TimerAction): Promise<PaperReaderOutcome<TimerWatchFrame>>
  exportMarkdown(paperId: PaperId): Promise<PaperReaderOutcome<MarkdownExport>>
  audio(paperId: PaperId): Promise<PaperReaderOutcome<AudioDetail>>
  watchAudio(paperId: PaperId, signal?: AbortSignal): AsyncIterable<PaperReaderOutcome<AudioDetail>>
  generateAudio(paperId: PaperId): Promise<PaperReaderOutcome<AudioProgress>>
  cancelAudio(paperId: PaperId): Promise<PaperReaderOutcome<AudioProgress>>
  audioClip(
    paperId: PaperId,
    sentenceId: SentenceId,
    lang: AudioLang,
  ): Promise<PaperReaderOutcome<AudioClip>>
  exportMp3(paperId: PaperId, order: AudioOrder): Promise<PaperReaderOutcome<Mp3Export>>
  ttsHealth(): Promise<PaperReaderOutcome<TtsHealth>>
  figureImage(paperId: PaperId, figureId: string): Promise<PaperReaderOutcome<FigureImage>>
  reextract(paperId: PaperId): Promise<PaperReaderOutcome<PaperSummary>>
  consultTarget(paperId: PaperId): Promise<PaperReaderOutcome<ConsultTarget>>
  setConsultSession(paperId: PaperId, sessionId: string): Promise<PaperReaderOutcome<ConsultTarget>>
}

export const PAPER_READER_REMOTE_METHODS = [
  "library",
  "paper",
  "section",
  "watchLibrary",
  "watchPaper",
  "open",
  "uploadPdf",
  "search",
  "retryTranslation",
  "saveMemo",
  "updateTimer",
  "exportMarkdown",
  "audio",
  "watchAudio",
  "generateAudio",
  "cancelAudio",
  "audioClip",
  "exportMp3",
  "ttsHealth",
  "consultTarget",
  "setConsultSession",
  "figureImage",
  "reextract",
] as const satisfies readonly (keyof PaperReaderRemoteApi)[]
