import type { AudioDetail, AudioLang, AudioOrder, AudioPlaylistEntry } from "../../shared/audio"
import { entryMatchesOrder } from "../../shared/audio"
import type { SentenceViewMode } from "./preferences"
import type { StorageLike } from "./store"

export interface PlayerPosition {
  readonly sentenceId: string
  readonly sectionId: string
  readonly lang: AudioLang
}

export const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const
const SPEED_KEY = "paper-reader.audio-speed.v1"

export function orderOf(view: SentenceViewMode): AudioOrder {
  return view
}

export function entryKey(entry: Pick<AudioPlaylistEntry, "sentenceId" | "lang">): string {
  return `${entry.sentenceId}:${entry.lang}`
}

/** Entries the player reads for the current view, in order: only generated clips. */
export function playable(
  detail: AudioDetail | null,
  view: SentenceViewMode,
): readonly AudioPlaylistEntry[] {
  if (detail === null) return []
  const order = orderOf(view)
  return detail.playlist.filter((entry) => entry.ready && entryMatchesOrder(entry, order))
}

/** Index of the first playable entry of a sentence, or of the next sentence that has audio. */
export function indexFromSentence(
  detail: AudioDetail | null,
  view: SentenceViewMode,
  sentenceId: string,
): number {
  const list = playable(detail, view)
  const direct = list.findIndex((entry) => entry.sentenceId === sentenceId)
  if (direct >= 0 || detail === null) return direct
  const start = detail.playlist.findIndex((entry) => entry.sentenceId === sentenceId)
  if (start < 0) return -1
  const later = new Set(detail.playlist.slice(start).map(entryKey))
  return list.findIndex((entry) => later.has(entryKey(entry)))
}

export function readSpeed(storage: StorageLike | undefined): number {
  const value = Number(storage?.getItem(SPEED_KEY))
  return (SPEEDS as readonly number[]).includes(value) ? value : 1
}

export function writeSpeed(storage: StorageLike | undefined, speed: number): void {
  try {
    storage?.setItem(SPEED_KEY, String(speed))
  } catch {
    // Storage may be unavailable; the speed still applies for this page.
  }
}

export function clipBlob(dataBase64: string, mime: string): Blob {
  const binary = atob(dataBase64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}
