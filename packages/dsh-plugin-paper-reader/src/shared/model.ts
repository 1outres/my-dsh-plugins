/** Stable identifiers are opaque to both halves; never derive meaning from them in the UI. */
export type PaperId = string
export type SectionId = string
export type SentenceId = string
export type ReferenceId = string

export const PAPER_READER_RECORD_VERSION = 1 as const
export const DEFAULT_TIMER_MINUTES = 60
export const DEFAULT_TRANSLATION_BATCH_SIZE = 12
export const MAX_PDF_UPLOAD_BYTES = 25 * 1024 * 1024

export const SECTION_BUCKETS = [
  "abstract",
  "conclusion",
  "results",
  "related_work",
  "introduction",
  "method",
  "discussion",
  "appendix",
  "references",
] as const

export type SectionBucket = (typeof SECTION_BUCKETS)[number]

export const MEMO_QUESTION_IDS = ["q1", "q2", "q3", "q4", "q5", "q6"] as const
export type MemoQuestionId = (typeof MEMO_QUESTION_IDS)[number]

export const MEMO_QUESTIONS_JA: Readonly<Record<MemoQuestionId, string>> = {
  q1: "どんなもの？",
  q2: "先行研究と比べてどこがすごい？",
  q3: "技術や手法のキモはどこ？",
  q4: "どうやって有効だと検証した？",
  q5: "議論はある？",
  q6: "次に読むべき論文は？",
}

export type PaperSource =
  | { readonly kind: "pdf-path"; readonly path: string }
  | { readonly kind: "url"; readonly url: string; readonly resolvedUrl: string }
  | { readonly kind: "upload"; readonly fileName: string }

export interface PaperSummary {
  readonly id: PaperId
  readonly title: string
  readonly authors: readonly string[]
  readonly year: number | null
  readonly doi: string | null
  readonly arxivId: string | null
  readonly source: PaperSource
  readonly markdownPath: string | null
  readonly createdAt: number
  readonly updatedAt: number
}

export interface SentenceBlock {
  readonly kind: "sentence"
  readonly id: SentenceId
  readonly role: "body" | "caption"
  readonly en: string
  /** Null means not translated yet. An empty string is never a valid completed translation. */
  readonly ja: string | null
}

export interface EquationBlock {
  readonly kind: "equation"
  readonly id: string
  readonly text: string
  readonly format: "latex" | "text"
}

export interface CodeBlock {
  readonly kind: "code"
  readonly id: string
  readonly text: string
  readonly language: string | null
}

/** A figure or table image, placed right before its caption sentences. */
export interface FigureBlock {
  readonly kind: "figure"
  readonly id: string
  /** "Figure 3" or "Table 1", as printed in the caption. */
  readonly label: string
  /** File name under `.paper-reader/figures/<paper id>/`. */
  readonly file: string
  readonly mime: string
  readonly width: number | null
  readonly height: number | null
}

/** Bytes of a figure image for the panel. */
export interface FigureImage {
  readonly mime: string
  readonly dataBase64: string
}

export type PaperBlock = SentenceBlock | EquationBlock | CodeBlock | FigureBlock

export interface PaperReference {
  readonly id: ReferenceId
  /** The printed label, such as [12], when one was present. */
  readonly label: string | null
  /** Verbatim reference text. It is never sent to the translation model. */
  readonly text: string
  readonly doi: string | null
  readonly url: string | null
}

export interface PaperSection {
  readonly id: SectionId
  readonly bucket: SectionBucket
  readonly originalHeading: string
  /** Zero-based order in the source, retained within each bucket. */
  readonly sourceOrder: number
  readonly blocks: readonly PaperBlock[]
  /** References belonging to a references-bucket section, in original order. */
  readonly referenceIds: readonly ReferenceId[]
}

export type PaperSectionToc = Omit<PaperSection, "blocks" | "referenceIds"> & {
  readonly sentenceCount: number
  readonly translatedCount: number
}

export type TranslationStatus = "idle" | "queued" | "running" | "complete" | "error"

export interface TranslationProgress {
  readonly status: TranslationStatus
  readonly total: number
  readonly completed: number
  readonly attempt: number
  readonly provider: string | null
  readonly model: string | null
  readonly error: string | null
  readonly updatedAt: number
  readonly nextRetryAt: number | null
}

export interface MemoAnswer {
  /** User-authored only. The agent and translation worker must never write this field. */
  readonly text: string
  /** Used by q6; always empty for q1-q5. */
  readonly referenceIds: readonly ReferenceId[]
}

export type PaperMemo = Readonly<Record<MemoQuestionId, MemoAnswer>> & {
  readonly revision: number
  readonly updatedAt: number
}

export type TimerStatus = "idle" | "running" | "paused" | "expired"

export interface PaperTimer {
  readonly status: TimerStatus
  readonly durationMs: number
  /** Authoritative remaining time at updatedAt while idle/paused/expired. */
  readonly remainingMs: number
  /** Host epoch milliseconds. Null except while running. */
  readonly endsAt: number | null
  readonly updatedAt: number
  readonly expiredAt: number | null
  /** Incremented on each new expiry so a client can notify and focus the memo exactly once. */
  readonly memoPromptSeq: number
}

export interface PaperDetail {
  readonly revision: number
  readonly serverNow: number
  readonly summary: PaperSummary
  readonly sections: readonly PaperSectionToc[]
  readonly references: readonly PaperReference[]
  readonly translation: TranslationProgress
  readonly memo: PaperMemo
  readonly timer: PaperTimer
}

export interface LibrarySnapshot {
  readonly serverNow: number
  readonly papers: readonly PaperSummary[]
}

export type PaperWatchFrame =
  | { readonly kind: "detail"; readonly value: PaperDetail }
  | {
      readonly kind: "summary"
      readonly paperId: PaperId
      readonly revision: number
      readonly serverNow: number
      readonly value: PaperSummary
    }
  | {
      readonly kind: "translation"
      readonly paperId: PaperId
      readonly revision: number
      readonly serverNow: number
      readonly value: TranslationProgress
    }
  | {
      readonly kind: "section"
      readonly paperId: PaperId
      readonly revision: number
      readonly serverNow: number
      readonly sectionId: SectionId
    }
  | {
      readonly kind: "memo"
      readonly paperId: PaperId
      readonly revision: number
      readonly serverNow: number
      readonly value: PaperMemo
    }
  | {
      readonly kind: "timer"
      readonly paperId: PaperId
      readonly revision: number
      readonly serverNow: number
      readonly value: PaperTimer
    }

export type PaperReaderErrorCode =
  | "paper_not_found"
  | "section_not_found"
  | "invalid_input"
  | "memo_conflict"
  | "fetch_failed"
  | "paywalled"
  | "extraction_failed"
  | "upload_too_large"
  | "translation_unavailable"
  | "translation_failed"
  | "storage_failed"
  | "audio_not_ready"
  | "tts_unavailable"

export interface PaperReaderError {
  readonly code: PaperReaderErrorCode
  readonly message: string
  /** Current memo revision when code is memo_conflict. */
  readonly currentRevision?: number
}

export type PaperReaderOutcome<T> =
  | { readonly status: "ok"; readonly value: T }
  | { readonly status: "error"; readonly error: PaperReaderError }

export type OpenPaperInput =
  | { readonly kind: "path"; readonly path: string }
  | { readonly kind: "url"; readonly url: string }

export interface PdfUploadInput {
  readonly fileName: string
  /** Standard base64, at most MAX_PDF_UPLOAD_BYTES after decoding. */
  readonly dataBase64: string
}

export interface PaperCandidate {
  readonly title: string
  readonly authors: readonly string[]
  readonly year: number | null
  readonly doi: string | null
  readonly arxivId: string | null
  /** Canonical HTTP(S) location to pass to open({ kind: "url", url }). */
  readonly url: string
  readonly venue: string | null
}

export type TimerAction =
  | { readonly kind: "start" }
  | { readonly kind: "pause" }
  | { readonly kind: "reset" }
  | { readonly kind: "extend"; readonly minutes: number }
  | { readonly kind: "setDuration"; readonly minutes: number }

export interface MarkdownExport {
  readonly path: string
  readonly exportedAt: number
}

export interface PaperReaderRecord {
  readonly recordVersion: typeof PAPER_READER_RECORD_VERSION
  readonly revision: number
  readonly summary: PaperSummary
  readonly sections: readonly PaperSection[]
  readonly references: readonly PaperReference[]
  readonly translation: TranslationProgress
  readonly memo: PaperMemo
  readonly timer: PaperTimer
}

export type TimerWatchFrame = Extract<PaperWatchFrame, { readonly kind: "timer" }>
