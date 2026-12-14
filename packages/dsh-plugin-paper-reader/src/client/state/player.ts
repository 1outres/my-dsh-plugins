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

/** A place in the playlist: a passage and a sentence within it. */
export interface PlayPoint {
  readonly index: number
  readonly sentenceIndex: number
}

/** Where to start for a sentence: its passage, or the next passage that has audio. */
export function pointFromSentence(
  detail: AudioDetail | null,
  view: SentenceViewMode,
  sentenceId: string,
): PlayPoint | null {
  const list = playable(detail, view)
  const direct = list.findIndex((entry) => entry.sentenceIds.includes(sentenceId))
  if (direct >= 0) {
    return { index: direct, sentenceIndex: list[direct]?.sentenceIds.indexOf(sentenceId) ?? 0 }
  }
  if (detail === null) return null
  const start = detail.playlist.findIndex((entry) => entry.sentenceIds.includes(sentenceId))
  if (start < 0) return null
  const later = new Set(detail.playlist.slice(start).map(entryKey))
  const index = list.findIndex((entry) => later.has(entryKey(entry)))
  return index < 0 ? null : { index, sentenceIndex: 0 }
}

/** The sentence being read at a time within a passage. */
export function sentenceAt(entry: AudioPlaylistEntry, timeMs: number): number {
  const timings = entry.timings ?? [0]
  let current = 0
  for (const [index, start] of timings.entries()) if (timeMs + 40 >= start) current = index
  return Math.min(current, Math.max(0, entry.sentenceIds.length - 1))
}

/** Start time of a sentence within its passage. */
export function startOf(entry: AudioPlaylistEntry, sentenceIndex: number): number {
  return entry.timings?.[sentenceIndex] ?? 0
}

/** The point one sentence before or after, crossing passages. */
export function step(
  list: readonly AudioPlaylistEntry[],
  point: PlayPoint,
  delta: 1 | -1,
): PlayPoint | null {
  const entry = list[point.index]
  if (entry === undefined) return null
  const within = point.sentenceIndex + delta
  if (within >= 0 && within < entry.sentenceIds.length) {
    return { index: point.index, sentenceIndex: within }
  }
  const next = list[point.index + delta]
  if (next === undefined) return null
  return { index: point.index + delta, sentenceIndex: delta > 0 ? 0 : next.sentenceIds.length - 1 }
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
