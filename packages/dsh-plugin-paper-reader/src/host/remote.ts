import type { Context } from "@deepseek-ai/cordis"
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol"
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
import { PAPER_READER_SERVICE, type PaperReaderRemoteApi } from "../shared/remote"

const API = Symbol("paperReaderRemoteApi")

/** Typert Remote service `paperReader`; one-line delegation only. */
export class PaperReaderRemoteService extends TypertRemoteService implements PaperReaderRemoteApi {
  [API]: PaperReaderRemoteApi

  constructor(ctx: Context, api: PaperReaderRemoteApi) {
    super(ctx, PAPER_READER_SERVICE)
    this[API] = api
  }

  @Remote
  async library(): Promise<PaperReaderOutcome<LibrarySnapshot>> {
    return await this[API].library()
  }

  @Remote
  async paper(paperId: PaperId): Promise<PaperReaderOutcome<PaperDetail>> {
    return await this[API].paper(paperId)
  }

  @Remote
  async section(paperId: PaperId, sectionId: SectionId): Promise<PaperReaderOutcome<PaperSection>> {
    return await this[API].section(paperId, sectionId)
  }

  @Remote({ mode: "stream" })
  async *watchLibrary(signal?: AbortSignal): AsyncIterable<PaperReaderOutcome<LibrarySnapshot>> {
    yield* this[API].watchLibrary(signal)
  }

  @Remote({ mode: "stream" })
  async *watchPaper(
    paperId: PaperId,
    signal?: AbortSignal,
  ): AsyncIterable<PaperReaderOutcome<PaperWatchFrame>> {
    yield* this[API].watchPaper(paperId, signal)
  }

  @Remote
  async open(input: OpenPaperInput): Promise<PaperReaderOutcome<PaperSummary>> {
    return await this[API].open(input)
  }

  @Remote
  async uploadPdf(input: PdfUploadInput): Promise<PaperReaderOutcome<PaperSummary>> {
    return await this[API].uploadPdf(input)
  }

  @Remote
  async search(
    query: string,
    limit?: number,
  ): Promise<PaperReaderOutcome<readonly PaperCandidate[]>> {
    return await this[API].search(query, limit)
  }

  @Remote
  async retryTranslation(paperId: PaperId): Promise<PaperReaderOutcome<TranslationProgress>> {
    return await this[API].retryTranslation(paperId)
  }

  @Remote
  async saveMemo(
    paperId: PaperId,
    baseRevision: number,
    memo: PaperMemo,
  ): Promise<PaperReaderOutcome<PaperMemo>> {
    return await this[API].saveMemo(paperId, baseRevision, memo)
  }

  @Remote
  async updateTimer(
    paperId: PaperId,
    action: TimerAction,
  ): Promise<PaperReaderOutcome<TimerWatchFrame>> {
    return await this[API].updateTimer(paperId, action)
  }

  @Remote
  async exportMarkdown(paperId: PaperId): Promise<PaperReaderOutcome<MarkdownExport>> {
    return await this[API].exportMarkdown(paperId)
  }

  @Remote
  async audio(paperId: PaperId): Promise<PaperReaderOutcome<AudioDetail>> {
    return await this[API].audio(paperId)
  }

  @Remote({ mode: "stream" })
  async *watchAudio(
    paperId: PaperId,
    signal?: AbortSignal,
  ): AsyncIterable<PaperReaderOutcome<AudioDetail>> {
    yield* this[API].watchAudio(paperId, signal)
  }

  @Remote
  async generateAudio(paperId: PaperId): Promise<PaperReaderOutcome<AudioProgress>> {
    return await this[API].generateAudio(paperId)
  }

  @Remote
  async cancelAudio(paperId: PaperId): Promise<PaperReaderOutcome<AudioProgress>> {
    return await this[API].cancelAudio(paperId)
  }

  @Remote
  async audioClip(
    paperId: PaperId,
    sentenceId: SentenceId,
    lang: AudioLang,
  ): Promise<PaperReaderOutcome<AudioClip>> {
    return await this[API].audioClip(paperId, sentenceId, lang)
  }

  @Remote
  async exportMp3(paperId: PaperId, order: AudioOrder): Promise<PaperReaderOutcome<Mp3Export>> {
    return await this[API].exportMp3(paperId, order)
  }

  @Remote
  async ttsHealth(): Promise<PaperReaderOutcome<TtsHealth>> {
    return await this[API].ttsHealth()
  }

  @Remote
  async figureImage(paperId: PaperId, figureId: string): Promise<PaperReaderOutcome<FigureImage>> {
    return await this[API].figureImage(paperId, figureId)
  }

  @Remote
  async reextract(paperId: PaperId): Promise<PaperReaderOutcome<PaperSummary>> {
    return await this[API].reextract(paperId)
  }

  @Remote
  async consultTarget(paperId: PaperId): Promise<PaperReaderOutcome<ConsultTarget>> {
    return await this[API].consultTarget(paperId)
  }

  @Remote
  async setConsultSession(
    paperId: PaperId,
    sessionId: string,
  ): Promise<PaperReaderOutcome<ConsultTarget>> {
    return await this[API].setConsultSession(paperId, sessionId)
  }
}
