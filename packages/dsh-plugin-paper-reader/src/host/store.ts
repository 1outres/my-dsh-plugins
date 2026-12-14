import { createHash } from "node:crypto"
import { access, readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { z } from "zod"
import {
  PAPER_READER_RECORD_VERSION,
  type PaperId,
  type PaperReaderRecord,
  type PaperSummary,
  type PaperWatchFrame,
  SECTION_BUCKETS,
} from "../shared/model"
import type { Clock, PaperStore } from "./contract"
import { EventBus } from "./events"
import { assertSafeId, atomicWrite, ensureDirectory, exportBaseName } from "./paths"

const summarySchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  authors: z.array(z.string()),
  year: z.number().int().nullable(),
  doi: z.string().nullable(),
  arxivId: z.string().nullable(),
  source: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("pdf-path"), path: z.string() }),
    z.object({ kind: z.literal("url"), url: z.url(), resolvedUrl: z.url() }),
    z.object({ kind: z.literal("upload"), fileName: z.string() }),
  ]),
  markdownPath: z.string().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
})
const sentenceSchema = z.object({
  kind: z.literal("sentence"),
  id: z.string(),
  role: z.enum(["body", "caption"]),
  en: z.string().min(1),
  ja: z.string().min(1).nullable(),
})
const blockSchema = z.discriminatedUnion("kind", [
  sentenceSchema,
  z.object({
    kind: z.literal("equation"),
    id: z.string(),
    text: z.string(),
    format: z.enum(["latex", "text"]),
  }),
  z.object({
    kind: z.literal("figure"),
    id: z.string(),
    label: z.string(),
    file: z.string().regex(/^[A-Za-z0-9._-]+$/u),
    mime: z.string(),
    width: z.number().nullable(),
    height: z.number().nullable(),
  }),
  z.object({
    kind: z.literal("code"),
    id: z.string(),
    text: z.string(),
    language: z.string().nullable(),
  }),
])
const referenceSchema = z.object({
  id: z.string(),
  label: z.string().nullable(),
  text: z.string(),
  doi: z.string().nullable(),
  url: z.string().nullable(),
})
const sectionSchema = z.object({
  id: z.string(),
  bucket: z.enum(SECTION_BUCKETS),
  originalHeading: z.string(),
  sourceOrder: z.number().int().nonnegative(),
  blocks: z.array(blockSchema),
  referenceIds: z.array(z.string()),
})
const memoSchema = z.object({
  q1: z.object({ text: z.string(), referenceIds: z.array(z.string()).max(0) }),
  q2: z.object({ text: z.string(), referenceIds: z.array(z.string()).max(0) }),
  q3: z.object({ text: z.string(), referenceIds: z.array(z.string()).max(0) }),
  q4: z.object({ text: z.string(), referenceIds: z.array(z.string()).max(0) }),
  q5: z.object({ text: z.string(), referenceIds: z.array(z.string()).max(0) }),
  q6: z.object({ text: z.string(), referenceIds: z.array(z.string()) }),
  revision: z.number().int().nonnegative(),
  updatedAt: z.number(),
})
export const paperRecordSchema = z.object({
  recordVersion: z.literal(PAPER_READER_RECORD_VERSION),
  revision: z.number().int().nonnegative(),
  summary: summarySchema,
  sections: z.array(sectionSchema),
  references: z.array(referenceSchema),
  translation: z.object({
    status: z.enum(["idle", "queued", "running", "complete", "error"]),
    total: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative(),
    attempt: z.number().int().nonnegative(),
    provider: z.string().nullable(),
    model: z.string().nullable(),
    error: z.string().nullable(),
    updatedAt: z.number(),
    nextRetryAt: z.number().nullable(),
  }),
  memo: memoSchema,
  timer: z.object({
    status: z.enum(["idle", "running", "paused", "expired"]),
    durationMs: z.number().nonnegative(),
    remainingMs: z.number().nonnegative(),
    endsAt: z.number().nullable(),
    updatedAt: z.number(),
    expiredAt: z.number().nullable(),
    memoPromptSeq: z.number().int().nonnegative(),
  }),
})
const indexSchema = z.object({ version: z.literal(1), papers: z.array(summarySchema) })

interface Events extends Record<string, unknown> {
  library: undefined
  paper: { id: PaperId; frame: PaperWatchFrame }
}

export class JsonPaperStore implements PaperStore {
  readonly #root: string
  readonly #clock: Clock
  readonly #records = new Map<string, PaperReaderRecord>()
  readonly #uploadHashes = new Map<string, string>()
  readonly #tails = new Map<string, Promise<void>>()
  readonly #events = new EventBus<Events>()
  readonly #libraryListeners = new Set<() => void>()
  readonly #paperListeners = new Map<string, Set<(frame: PaperWatchFrame) => void>>()

  constructor(root: string, clock: Clock = { now: Date.now }) {
    this.#root = root
    this.#clock = clock
  }

  async initialize(): Promise<void> {
    await Promise.all([
      ensureDirectory(join(this.#root, ".paper-reader", "papers")),
      ensureDirectory(join(this.#root, ".paper-reader", "sources")),
      ensureDirectory(join(this.#root, ".paper-reader", "tmp")),
    ])
    let index: z.infer<typeof indexSchema> = { version: 1, papers: [] }
    try {
      index = indexSchema.parse(
        JSON.parse(await readFile(join(this.#root, ".paper-reader", "index.json"), "utf8")),
      )
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
    for (const summary of index.papers) {
      const record = await this.#readRecord(summary.id)
      this.#records.set(record.summary.id, record)
      if (record.summary.source.kind === "upload") {
        try {
          const bytes = await readFile(this.sourcePath(record.summary.id, "pdf"))
          this.#uploadHashes.set(
            createHash("sha256").update(bytes).digest("hex"),
            record.summary.id,
          )
        } catch {
          // A missing retained source does not invalidate the authoritative JSON record.
        }
      }
    }
    const files = await readdir(join(this.#root, ".paper-reader", "papers"))
    const known = new Set(index.papers.map((paper) => `${paper.id}.json`))
    for (const file of files) {
      if (!file.endsWith(".json") || known.has(file)) continue
      try {
        const record = await this.#readRecord(file.slice(0, -5))
        this.#records.set(record.summary.id, record)
      } catch (error) {
        console.warn(
          `paper-reader: ignored corrupt record ${file}: ${(error instanceof Error ? error.message : String(error)).slice(0, 160)}`,
        )
      }
    }
  }

  list(): readonly PaperReaderRecord[] {
    return [...this.#records.values()]
      .sort((left, right) => right.summary.updatedAt - left.summary.updatedAt)
      .map(clone)
  }

  get(id: PaperId): PaperReaderRecord | undefined {
    const record = this.#records.get(id)
    return record === undefined ? undefined : clone(record)
  }

  findBySource(input: Parameters<PaperStore["findBySource"]>[0]): PaperReaderRecord | undefined {
    const record = [...this.#records.values()].find((candidate) => {
      if (input.kind === "path") {
        return (
          candidate.summary.source.kind === "pdf-path" &&
          candidate.summary.source.path === input.path
        )
      }
      return (
        candidate.summary.source.kind === "url" &&
        (candidate.summary.source.url === input.url ||
          candidate.summary.source.resolvedUrl === input.url)
      )
    })
    return record === undefined ? undefined : clone(record)
  }

  findByUploadHash(hash: string): PaperReaderRecord | undefined {
    const id = this.#uploadHashes.get(hash)
    return id === undefined ? undefined : this.get(id)
  }

  async create(record: PaperReaderRecord, uploadHash?: string): Promise<PaperReaderRecord> {
    return await this.#run(record.summary.id, async () => {
      if (this.#records.has(record.summary.id)) throw new Error("Paper id already exists.")
      paperRecordSchema.parse(record)
      await this.#writeRecord(record)
      this.#records.set(record.summary.id, clone(record))
      if (uploadHash !== undefined) this.#uploadHashes.set(uploadHash, record.summary.id)
      await this.#writeIndex()
      this.#emitLibrary()
      return clone(record)
    })
  }

  async update(
    id: PaperId,
    mutate: (record: PaperReaderRecord) => PaperReaderRecord,
    frame?: (record: PaperReaderRecord) => PaperWatchFrame | readonly PaperWatchFrame[],
  ): Promise<PaperReaderRecord> {
    return await this.#run(id, async () => {
      const previous = this.#records.get(id)
      if (previous === undefined) throw new Error(`Unknown paper ${id}.`)
      const now = this.#clock.now()
      const changed = mutate(clone(previous))
      const next: PaperReaderRecord = {
        ...changed,
        revision: previous.revision + 1,
        summary: { ...changed.summary, updatedAt: now },
      }
      paperRecordSchema.parse(next)
      await this.#writeRecord(next)
      this.#records.set(id, clone(next))
      await this.#writeIndex()
      const frames = frame === undefined ? diffFrames(previous, next, now) : [frame(next)].flat()
      for (const value of frames) this.#emitPaper(id, value)
      this.#emitLibrary()
      return clone(next)
    })
  }

  watchLibrary(listener: () => void): () => void {
    this.#libraryListeners.add(listener)
    return () => this.#libraryListeners.delete(listener)
  }

  watchPaper(id: PaperId, listener: (frame: PaperWatchFrame) => void): () => void {
    const listeners = this.#paperListeners.get(id) ?? new Set()
    listeners.add(listener)
    this.#paperListeners.set(id, listeners)
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0) this.#paperListeners.delete(id)
    }
  }

  /** Directory of a paper's figure images. */
  figureDir(id: PaperId): string {
    return join(this.#root, ".paper-reader", "figures", assertSafeId(id))
  }

  sourcePath(id: PaperId, extension: "pdf" | "html"): string {
    return join(this.#root, ".paper-reader", "sources", `${assertSafeId(id)}.${extension}`)
  }

  /**
   * Markdown export path for a paper: its previous export when present,
   * otherwise a slug name, suffixed with the id prefix when another paper or an
   * unrelated existing file already uses that name.
   */
  async nextExportPath(record: PaperReaderRecord): Promise<string> {
    if (record.summary.markdownPath !== null) return record.summary.markdownPath
    const name = (collision: boolean): string =>
      join(
        this.#root,
        exportBaseName(
          record.summary.id,
          record.summary.title,
          record.summary.authors,
          record.summary.year,
          collision,
        ),
      )
    const plainPath = name(false)
    const usedByOther = [...this.#records.values()].some(
      (other) => other.summary.id !== record.summary.id && other.summary.markdownPath === plainPath,
    )
    const exists = await access(plainPath).then(
      () => true,
      () => false,
    )
    return usedByOther || exists ? name(true) : plainPath
  }

  async #readRecord(id: string): Promise<PaperReaderRecord> {
    const text = await readFile(
      join(this.#root, ".paper-reader", "papers", `${assertSafeId(id)}.json`),
      "utf8",
    )
    return paperRecordSchema.parse(JSON.parse(text))
  }

  async #writeRecord(record: PaperReaderRecord): Promise<void> {
    await atomicWrite(
      join(this.#root, ".paper-reader", "papers", `${assertSafeId(record.summary.id)}.json`),
      `${JSON.stringify(record, null, 2)}\n`,
    )
  }

  async #writeIndex(): Promise<void> {
    const papers: PaperSummary[] = this.list().map((record) => record.summary)
    await atomicWrite(
      join(this.#root, ".paper-reader", "index.json"),
      `${JSON.stringify({ version: 1, papers }, null, 2)}\n`,
    )
  }

  #emitLibrary(): void {
    this.#events.emit("library", undefined)
    for (const listener of [...this.#libraryListeners]) {
      try {
        listener()
      } catch {
        // Notifications are best effort after durable commits.
      }
    }
  }

  #emitPaper(id: string, frame: PaperWatchFrame): void {
    this.#events.emit("paper", { id, frame })
    for (const listener of [...(this.#paperListeners.get(id) ?? [])]) {
      try {
        listener(frame)
      } catch {
        // Notifications are best effort after durable commits.
      }
    }
  }

  async #run<T>(id: string, operation: () => Promise<T>): Promise<T> {
    const tail = this.#tails.get(id) ?? Promise.resolve()
    const result = tail.then(operation)
    const settled = result.then(
      () => undefined,
      () => undefined,
    )
    this.#tails.set(id, settled)
    void settled.then(() => {
      if (this.#tails.get(id) === settled) this.#tails.delete(id)
    })
    return await result
  }
}

function clone<T>(value: T): T {
  return structuredClone(value)
}

function diffFrames(
  previous: PaperReaderRecord,
  next: PaperReaderRecord,
  now: number,
): PaperWatchFrame[] {
  const id = next.summary.id
  const base = { paperId: id, revision: next.revision, serverNow: now }
  const frames: PaperWatchFrame[] = []
  if (JSON.stringify(previous.summary) !== JSON.stringify(next.summary)) {
    frames.push({ kind: "summary", ...base, value: next.summary })
  }
  if (JSON.stringify(previous.translation) !== JSON.stringify(next.translation)) {
    frames.push({ kind: "translation", ...base, value: next.translation })
  }
  if (JSON.stringify(previous.memo) !== JSON.stringify(next.memo)) {
    frames.push({ kind: "memo", ...base, value: next.memo })
  }
  if (JSON.stringify(previous.timer) !== JSON.stringify(next.timer)) {
    frames.push({ kind: "timer", ...base, value: next.timer })
  }
  for (const section of next.sections) {
    const before = previous.sections.find((candidate) => candidate.id === section.id)
    if (JSON.stringify(before) !== JSON.stringify(section)) {
      frames.push({ kind: "section", ...base, sectionId: section.id })
    }
  }
  return frames
}
