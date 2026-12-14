import { createHash } from "node:crypto"
import { readFile, rm, stat } from "node:fs/promises"
import { join } from "node:path"
import {
  MAX_PDF_UPLOAD_BYTES,
  PAPER_READER_RECORD_VERSION,
  type PaperReaderRecord,
  type PaperSource,
  type PdfUploadInput,
} from "../shared/model"
import type { Clock, IdGenerator, PaperStore } from "./contract"
import { fail, PaperReaderOperationError } from "./errors"
import { arxivIdOf, type FetchedSource, httpUrl } from "./fetch"
import { emptyMemo } from "./memo"
import type { ClassificationFallback, SourceDocument } from "./parse/document"
import { parseDocument } from "./parse/document"
import { attachFigures } from "./parse/figures"
import { absolutePdfPath, atomicWrite, normalizedPdfPath } from "./paths"
import { newTimer } from "./timer"
import { countProgress } from "./translate/worker"

export interface OpenDeps {
  readonly store: PaperStore
  readonly clock: Clock
  readonly ids: IdGenerator
  readonly fetchPaper: (url: string) => Promise<FetchedSource>
  readonly extractPdf: (bytes: Uint8Array) => Promise<SourceDocument>
  readonly classify: () => ClassificationFallback | undefined
  readonly timerMinutes: () => number
  /**
   * Best-effort metadata for a local or uploaded PDF (for example the arXiv record when the
   * PDF names its arXiv id but carries no author metadata). Failures keep the PDF metadata.
   */
  readonly enrichPdfMetadata?: (document: SourceDocument) => Promise<SourceDocument>
}

export interface OpenResult {
  readonly record: PaperReaderRecord
  /** False when an existing library record was returned unchanged. */
  readonly created: boolean
}

const PDF_MAGIC = "%PDF-"

function assertPdfBytes(bytes: Uint8Array): void {
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== PDF_MAGIC) {
    fail("invalid_input", "The file is not a PDF.")
  }
}

/** Canonical identity used to deduplicate URL opens before any network request. */
export function canonicalUrl(url: string): string {
  const normalized = httpUrl(url)
  const arxivId = arxivIdOf(normalized)
  return arxivId === null ? normalized : `https://arxiv.org/abs/${arxivId}`
}

/** Opens papers: dedupe, resolve/extract, assign ids, empty memo/timer, persist. */
export class PaperOpener {
  readonly #deps: OpenDeps
  readonly #inFlight = new Map<string, Promise<OpenResult>>()

  constructor(deps: OpenDeps) {
    this.#deps = deps
  }

  async openPath(path: string): Promise<OpenResult> {
    if (!absolutePdfPath(path)) {
      fail("invalid_input", "Provide an absolute local path that ends in .pdf.")
    }
    const normalized = normalizedPdfPath(path)
    return await this.#single(`path:${normalized}`, async () => {
      const existing = this.#deps.store.findBySource({ kind: "path", path: normalized })
      if (existing !== undefined) return { record: existing, created: false }
      let bytes: Uint8Array
      try {
        const info = await stat(normalized)
        if (!info.isFile()) fail("invalid_input", "The PDF path is not a file.")
        if (info.size > MAX_PDF_UPLOAD_BYTES) fail("upload_too_large", "The PDF exceeds 25 MiB.")
        bytes = new Uint8Array(await readFile(normalized))
      } catch (error) {
        if (error instanceof PaperReaderOperationError) throw error
        fail(
          "invalid_input",
          `Cannot read the PDF file: ${(error as NodeJS.ErrnoException).code ?? "unknown error"}.`,
        )
      }
      assertPdfBytes(bytes)
      const document = await this.#enrich(await this.#deps.extractPdf(bytes))
      return await this.#create({ kind: "pdf-path", path: normalized }, document)
    })
  }

  async openUrl(url: string): Promise<OpenResult> {
    const canonical = canonicalUrl(url)
    return await this.#single(`url:${canonical}`, async () => {
      const existing =
        this.#deps.store.findBySource({ kind: "url", url: canonical }) ??
        this.#deps.store.findBySource({ kind: "url", url: httpUrl(url) })
      if (existing !== undefined) return { record: existing, created: false }
      const fetched = await this.#deps.fetchPaper(canonical)
      const resolved = this.#deps.store.findBySource({ kind: "url", url: fetched.resolvedUrl })
      if (resolved !== undefined) return { record: resolved, created: false }
      return await this.#create(
        { kind: "url", url: canonical, resolvedUrl: fetched.resolvedUrl },
        fetched.document,
        { bytes: fetched.bytes, extension: fetched.extension },
      )
    })
  }

  async upload(input: PdfUploadInput): Promise<OpenResult> {
    if (typeof input?.fileName !== "string" || typeof input.dataBase64 !== "string") {
      fail("invalid_input", "An upload needs fileName and dataBase64.")
    }
    const fileName = input.fileName.split(/[\\/]/u).at(-1)?.trim().slice(0, 255) ?? ""
    if (fileName === "") fail("invalid_input", "The upload needs a file name.")
    const data = input.dataBase64.replace(/\s+/gu, "")
    if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(data)) {
      fail("invalid_input", "The upload is not standard base64.")
    }
    if (
      Math.floor((data.length * 3) / 4) - (data.match(/=+$/u)?.[0].length ?? 0) >
      MAX_PDF_UPLOAD_BYTES
    ) {
      fail("upload_too_large", "The PDF exceeds 25 MiB.")
    }
    const bytes = new Uint8Array(Buffer.from(data, "base64"))
    if (bytes.byteLength > MAX_PDF_UPLOAD_BYTES) fail("upload_too_large", "The PDF exceeds 25 MiB.")
    assertPdfBytes(bytes)
    const hash = createHash("sha256").update(bytes).digest("hex")
    return await this.#single(`upload:${hash}`, async () => {
      const existing = this.#deps.store.findByUploadHash(hash)
      if (existing !== undefined) return { record: existing, created: false }
      const document = await this.#enrich(await this.#deps.extractPdf(bytes))
      return await this.#create(
        { kind: "upload", fileName },
        document,
        { bytes, extension: "pdf" },
        hash,
      )
    })
  }

  /**
   * Read a paper's saved PDF again (with the current extractor, such as OCR) and
   * replace its sections, references and figures. Translation starts over; the
   * title, memo and timer stay.
   */
  async reparse(paperId: string): Promise<PaperReaderRecord> {
    const record = this.#deps.store.get(paperId)
    if (record === undefined) fail("paper_not_found", "The paper is not in the library.")
    let bytes: Uint8Array
    try {
      bytes = new Uint8Array(await readFile(this.#deps.store.sourcePath(paperId, "pdf")))
    } catch {
      fail("extraction_failed", "Only papers with a saved PDF can be read again.")
    }
    const document = await this.#deps.extractPdf(bytes)
    const parsed = await parseDocument(document, this.#deps.classify())
    const counts = countProgress(parsed.sections)
    if (counts.total === 0) fail("extraction_failed", "No translatable body text was found.")
    const withFigures = attachFigures(parsed.sections, document.figures ?? [])
    const dir = this.#deps.store.figureDir(paperId)
    await rm(dir, { recursive: true, force: true })
    for (const figure of withFigures.files) {
      await atomicWrite(join(dir, figure.file), figure.data).catch(() => undefined)
    }
    await atomicWrite(join(dir, ".checked"), "").catch(() => undefined)
    const referenceIds = new Set(parsed.references.map((reference) => reference.id))
    const now = this.#deps.clock.now()
    return await this.#deps.store.update(paperId, (current) => ({
      ...current,
      sections: withFigures.sections,
      references: parsed.references,
      memo: {
        ...current.memo,
        q6: {
          ...current.memo.q6,
          referenceIds: current.memo.q6.referenceIds.filter((id) => referenceIds.has(id)),
        },
      },
      translation: {
        status: "idle",
        ...counts,
        attempt: 0,
        provider: null,
        model: null,
        error: null,
        updatedAt: now,
        nextRetryAt: null,
      },
    }))
  }

  async #enrich(document: SourceDocument): Promise<SourceDocument> {
    const enrich = this.#deps.enrichPdfMetadata
    if (enrich === undefined) return document
    try {
      return await enrich(document)
    } catch {
      return document
    }
  }

  async #single(key: string, operation: () => Promise<OpenResult>): Promise<OpenResult> {
    const running = this.#inFlight.get(key)
    if (running !== undefined) return await running
    const promise = operation().finally(() => this.#inFlight.delete(key))
    this.#inFlight.set(key, promise)
    return await promise
  }

  async #create(
    source: PaperSource,
    document: SourceDocument,
    retained?: { bytes: Uint8Array; extension: "pdf" | "html" },
    uploadHash?: string,
  ): Promise<OpenResult> {
    const parsed = await parseDocument(document, this.#deps.classify())
    const counts = countProgress(parsed.sections)
    if (counts.total === 0) {
      fail("extraction_failed", "No translatable body text was found in this paper.")
    }
    const id = this.#deps.ids.next()
    const now = this.#deps.clock.now()
    const withFigures = attachFigures(parsed.sections, document.figures ?? [])
    for (const figure of withFigures.files) {
      // Figures are optional: a failed write leaves the paper readable without them.
      await atomicWrite(join(this.#deps.store.figureDir(id), figure.file), figure.data).catch(
        () => undefined,
      )
    }
    if (retained !== undefined) {
      try {
        await atomicWrite(this.#deps.store.sourcePath(id, retained.extension), retained.bytes)
      } catch (error) {
        fail(
          "storage_failed",
          `Could not save the paper source: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
    const record: PaperReaderRecord = {
      recordVersion: PAPER_READER_RECORD_VERSION,
      revision: 0,
      summary: {
        id,
        title: parsed.title,
        authors: parsed.authors,
        year: parsed.year,
        doi: parsed.doi,
        arxivId: parsed.arxivId,
        source,
        markdownPath: null,
        createdAt: now,
        updatedAt: now,
      },
      sections: withFigures.sections,
      references: parsed.references,
      translation: {
        status: "idle",
        ...counts,
        attempt: 0,
        provider: null,
        model: null,
        error: null,
        updatedAt: now,
        nextRetryAt: null,
      },
      memo: emptyMemo(now),
      timer: newTimer(this.#deps.timerMinutes(), now),
    }
    return { record: await this.#deps.store.create(record, uploadHash), created: true }
  }
}
