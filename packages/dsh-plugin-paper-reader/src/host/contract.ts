import type { GenerateOptions, StreamChunk } from "@deepseek-ai/dsh-llm"
import type {
  OpenPaperInput,
  PaperCandidate,
  PaperId,
  PaperReaderRecord,
  PaperSection,
  PaperWatchFrame,
} from "../shared/model"

export interface Clock {
  now(): number
}

export interface IdGenerator {
  next(): string
}

export interface LlmPort {
  stream(options: GenerateOptions): AsyncIterable<StreamChunk>
}

export interface ModelSelectionPort {
  currentSelection(): { readonly provider: string; readonly model: string }
}

export interface FetchPort {
  fetch(url: string, init?: RequestInit): Promise<Response>
}

export interface PaperStore {
  initialize(): Promise<void>
  list(): readonly PaperReaderRecord[]
  get(id: PaperId): PaperReaderRecord | undefined
  findBySource(input: OpenPaperInput): PaperReaderRecord | undefined
  findByUploadHash(hash: string): PaperReaderRecord | undefined
  create(record: PaperReaderRecord, uploadHash?: string): Promise<PaperReaderRecord>
  update(
    id: PaperId,
    mutate: (record: PaperReaderRecord) => PaperReaderRecord,
    frame?: (record: PaperReaderRecord) => PaperWatchFrame | readonly PaperWatchFrame[],
  ): Promise<PaperReaderRecord>
  watchLibrary(listener: () => void): () => void
  watchPaper(id: PaperId, listener: (frame: PaperWatchFrame) => void): () => void
  sourcePath(id: PaperId, extension: "pdf" | "html"): string
  figureDir(id: PaperId): string
  nextExportPath(record: PaperReaderRecord): Promise<string>
}

export interface SearchPort {
  search(query: string, limit: number): Promise<readonly PaperCandidate[]>
}

export interface ParsedSource {
  readonly sections: readonly PaperSection[]
  readonly references: PaperReaderRecord["references"]
  readonly title: string
  readonly authors: readonly string[]
  readonly year: number | null
  readonly doi: string | null
  readonly arxivId: string | null
}
