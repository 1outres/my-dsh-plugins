import type { PaperId, SectionId, SentenceId } from "./model"

export type AudioLang = "en" | "ja"
/** Reading order of the player and the MP3 export; follows the sentence view toggle. */
export type AudioOrder = "bilingual" | "english" | "japanese"

export type AudioStatus = "idle" | "queued" | "running" | "complete" | "partial" | "error"

export interface AudioProgress {
  readonly status: AudioStatus
  /** Clips the paper needs now: every speakable English sentence and every speakable translation. */
  readonly total: number
  readonly ready: number
  readonly failed: number
  /** Language being generated while running. */
  readonly phase: AudioLang | "script" | null
  /** Share of the reading scripts written, 0 to 1, while the phase is "script". */
  readonly scriptProgress?: number
  readonly error: string | null
  readonly mp3Path: string | null
}

/**
 * One clip: a passage of consecutive sentences read in one breath, so the voice
 * flows across sentences. `sentenceId` is the passage id; `sentenceIds` are the
 * sentences it reads, and `timings` their start offsets within the clip.
 */
export interface AudioPlaylistEntry {
  readonly sentenceId: SentenceId
  readonly sentenceIds: readonly SentenceId[]
  /** Start of each sentence of `sentenceIds` in milliseconds; null until the clip exists. */
  readonly timings: readonly number[] | null
  readonly sectionId: SectionId
  readonly lang: AudioLang
  readonly ready: boolean
  readonly durationMs: number | null
  readonly error: string | null
}

export interface AudioDetail {
  readonly paperId: PaperId
  readonly progress: AudioProgress
  /** Ochiai order; per sentence the English clip, then the Japanese clip. */
  readonly playlist: readonly AudioPlaylistEntry[]
}

export interface AudioClip {
  readonly mime: string
  readonly dataBase64: string
  readonly durationMs: number
}

export interface Mp3Export {
  readonly path: string
  readonly durationMs: number
  readonly clips: number
  readonly missing: number
}

export interface TtsEngineInfo {
  readonly id: string
  readonly voice: string
  readonly loaded: boolean
  /** Engines with the same worker share one loaded model. */
  readonly worker?: string
}

export interface TtsHealth {
  readonly ok: boolean
  readonly url: string
  readonly engines: { readonly en: TtsEngineInfo | null; readonly ja: TtsEngineInfo | null }
  readonly error: string | null
}

export function entryMatchesOrder(
  entry: Pick<AudioPlaylistEntry, "lang">,
  order: AudioOrder,
): boolean {
  return order === "bilingual" || (order === "english" ? entry.lang === "en" : entry.lang === "ja")
}
