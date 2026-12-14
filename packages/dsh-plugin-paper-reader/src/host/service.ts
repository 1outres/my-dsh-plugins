import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type {
  FigureImage,
  LibrarySnapshot,
  MarkdownExport,
  OpenPaperInput,
  PaperCandidate,
  PaperDetail,
  PaperId,
  PaperMemo,
  PaperReaderRecord,
  PaperSection,
  PaperSectionToc,
  PaperSummary,
  PaperWatchFrame,
  PdfUploadInput,
  SectionId,
  TimerAction,
  TimerWatchFrame,
  TranslationProgress,
} from "../shared/model"
import type { Clock, PaperStore, SearchPort } from "./contract"
import { fail, PaperReaderOperationError } from "./errors"
import { renderMarkdown } from "./markdown"
import { validateMemo } from "./memo"
import type { OpenResult, PaperOpener } from "./open"
import { atomicWrite } from "./paths"
import type { TimerScheduler } from "./timer"
import type { TranslationCoordinator } from "./translate/worker"

export const SEARCH_LIMIT_MAX = 8
export const SEARCH_QUERY_MAX = 300

export interface PaperReaderServiceDeps {
  readonly store: PaperStore
  readonly clock: Clock
  readonly opener: PaperOpener
  readonly search: SearchPort
  readonly translation: Pick<TranslationCoordinator, "enqueue" | "retry">
  readonly timers: Pick<TimerScheduler, "update">
}

/** Table-of-contents entry without body blocks. */
export function tocOf(section: PaperSection): PaperSectionToc {
  let sentenceCount = 0
  let translatedCount = 0
  for (const block of section.blocks) {
    if (block.kind !== "sentence") continue
    sentenceCount++
    if (block.ja !== null) translatedCount++
  }
  return {
    id: section.id,
    bucket: section.bucket,
    originalHeading: section.originalHeading,
    sourceOrder: section.sourceOrder,
    sentenceCount,
    translatedCount,
  }
}

/** Application operations shared by the agent tool and the Remote API. */
export class PaperReaderService {
  readonly #deps: PaperReaderServiceDeps

  constructor(deps: PaperReaderServiceDeps) {
    this.#deps = deps
  }

  record(paperId: PaperId): PaperReaderRecord {
    if (typeof paperId !== "string" || paperId.trim() === "") {
      fail("invalid_input", "A paper id is required.")
    }
    const record = this.#deps.store.get(paperId)
    if (record === undefined) fail("paper_not_found", "The paper is not in the library.")
    return record
  }

  library(): LibrarySnapshot {
    return {
      serverNow: this.#deps.clock.now(),
      papers: this.#deps.store.list().map((record) => record.summary),
    }
  }

  detail(paperId: PaperId): PaperDetail {
    const record = this.record(paperId)
    return {
      revision: record.revision,
      serverNow: this.#deps.clock.now(),
      summary: record.summary,
      sections: record.sections.map(tocOf),
      references: record.references,
      translation: record.translation,
      memo: record.memo,
      timer: record.timer,
    }
  }

  section(paperId: PaperId, sectionId: SectionId): PaperSection {
    const section = this.record(paperId).sections.find((candidate) => candidate.id === sectionId)
    if (section === undefined)
      fail("section_not_found", "The section does not exist in this paper.")
    return section
  }

  watchLibrary(listener: () => void): () => void {
    return this.#deps.store.watchLibrary(listener)
  }

  watchPaper(paperId: PaperId, listener: (frame: PaperWatchFrame) => void): () => void {
    return this.#deps.store.watchPaper(paperId, listener)
  }

  /** Open a local PDF path or URL; starts background translation for new or unfinished papers. */
  async open(input: OpenPaperInput): Promise<OpenResult> {
    if (typeof input !== "object" || input === null)
      fail("invalid_input", "Open needs a path or URL.")
    let result: OpenResult
    if (input.kind === "path" && typeof input.path === "string") {
      result = await this.#deps.opener.openPath(input.path)
    } else if (input.kind === "url" && typeof input.url === "string") {
      result = await this.#deps.opener.openUrl(input.url)
    } else {
      fail("invalid_input", "Open needs a path or URL.")
    }
    return await this.#startTranslation(result)
  }

  async uploadPdf(input: PdfUploadInput): Promise<OpenResult> {
    return await this.#startTranslation(await this.#deps.opener.upload(input))
  }

  async search(query: string, limit = 5): Promise<readonly PaperCandidate[]> {
    if (typeof query !== "string" || query.trim() === "")
      fail("invalid_input", "Search needs keywords.")
    if (query.length > SEARCH_QUERY_MAX) {
      fail("invalid_input", `Search keywords must be at most ${SEARCH_QUERY_MAX} characters.`)
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > SEARCH_LIMIT_MAX) {
      fail(
        "invalid_input",
        `The search limit must be an integer from 1 through ${SEARCH_LIMIT_MAX}.`,
      )
    }
    return await this.#deps.search.search(query.trim(), limit)
  }

  async retryTranslation(paperId: PaperId): Promise<TranslationProgress> {
    this.record(paperId)
    return await this.#deps.translation.retry(paperId)
  }

  async saveMemo(paperId: PaperId, baseRevision: number, memo: PaperMemo): Promise<PaperMemo> {
    this.record(paperId)
    const updated = await this.#deps.store.update(
      paperId,
      (record) => ({
        ...record,
        memo: validateMemo(
          memo,
          record.memo,
          baseRevision,
          record.references,
          this.#deps.clock.now(),
        ),
      }),
      (record) => ({
        kind: "memo",
        paperId,
        revision: record.revision,
        serverNow: this.#deps.clock.now(),
        value: record.memo,
      }),
    )
    return updated.memo
  }

  async updateTimer(paperId: PaperId, action: TimerAction): Promise<TimerWatchFrame> {
    this.record(paperId)
    if (
      typeof action !== "object" ||
      action === null ||
      !["start", "pause", "reset", "extend", "setDuration"].includes(action.kind)
    ) {
      fail("invalid_input", "Unknown timer action.")
    }
    return await this.#deps.timers.update(paperId, action)
  }

  /** Read the saved PDF again with the current extractor and translate it anew. */
  async reextract(paperId: PaperId): Promise<PaperSummary> {
    const record = await this.#deps.opener.reparse(paperId)
    try {
      await this.#deps.translation.enqueue(paperId)
    } catch (error) {
      if (!(error instanceof PaperReaderOperationError)) throw error
    }
    return (this.#deps.store.get(paperId) ?? record).summary
  }

  async figureImage(paperId: PaperId, figureId: string): Promise<FigureImage> {
    const record = this.record(paperId)
    const figure = record.sections
      .flatMap((section) => section.blocks)
      .find((block) => block.kind === "figure" && block.id === figureId)
    if (figure === undefined || figure.kind !== "figure") {
      fail("section_not_found", "The figure does not exist in this paper.")
    }
    try {
      const data = await readFile(join(this.#deps.store.figureDir(paperId), figure.file))
      return { mime: figure.mime, dataBase64: data.toString("base64") }
    } catch {
      fail("storage_failed", "The figure image is missing.")
    }
  }

  async exportMarkdown(paperId: PaperId): Promise<MarkdownExport> {
    const record = this.record(paperId)
    const path = await this.#deps.store.nextExportPath(record)
    const exportedAt = this.#deps.clock.now()
    try {
      await atomicWrite(path, renderMarkdown(record, exportedAt))
    } catch (error) {
      fail(
        "storage_failed",
        `Could not write the Markdown file: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    if (record.summary.markdownPath !== path) {
      await this.#deps.store.update(paperId, (current) => ({
        ...current,
        summary: { ...current.summary, markdownPath: path },
      }))
    }
    return { path, exportedAt }
  }

  async #startTranslation(result: OpenResult): Promise<OpenResult> {
    const status = result.record.translation.status
    if (result.created || status === "idle" || status === "queued") {
      try {
        await this.#deps.translation.enqueue(result.record.summary.id)
      } catch (error) {
        if (!(error instanceof PaperReaderOperationError)) throw error
      }
    }
    const record = this.#deps.store.get(result.record.summary.id) ?? result.record
    return { record, created: result.created }
  }
}

export type { OpenResult, PaperSummary }
