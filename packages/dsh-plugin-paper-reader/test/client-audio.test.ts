import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { AudioPlayer } from "../src/client/AudioPlayer"
import { en, ja } from "../src/client/i18n"
import { SentencePair } from "../src/client/SentencePair"
import {
  playable,
  pointFromSentence,
  readSpeed,
  sentenceAt,
  startOf,
  step,
  writeSpeed,
} from "../src/client/state/player"
import type { AudioDetail, AudioPlaylistEntry } from "../src/shared/audio"
import { fakeBridge, memoryStorage } from "./client-support"

const t = (key: string, params: Record<string, unknown> = {}) =>
  String((ja as Record<string, string>)[key] ?? key).replace(/\{(\w+)\}/gu, (_, name) =>
    String(params[name] ?? ""),
  )

function entry(
  sentenceId: string,
  lang: "en" | "ja",
  ready = true,
  sentenceIds: string[] = [sentenceId],
): AudioPlaylistEntry {
  return {
    sentenceId,
    sentenceIds,
    timings: ready ? sentenceIds.map((_id, i) => i * 1000) : null,
    sectionId: "s1",
    lang,
    ready,
    durationMs: ready ? 1000 * sentenceIds.length : null,
    error: null,
  }
}

const DETAIL: AudioDetail = {
  paperId: "p1",
  progress: {
    status: "partial",
    total: 5,
    ready: 4,
    failed: 0,
    phase: null,
    error: null,
    mp3Path: null,
  },
  playlist: [
    entry("a", "en"),
    entry("a", "ja"),
    entry("b", "en"),
    entry("b", "ja", false),
    entry("c", "en"),
  ],
}

describe("player playlist", () => {
  it("follows the view toggle and skips clips that are not generated", () => {
    expect(playable(DETAIL, "bilingual").map((e) => `${e.sentenceId}:${e.lang}`)).toEqual([
      "a:en",
      "a:ja",
      "b:en",
      "c:en",
    ])
    expect(playable(DETAIL, "english").map((e) => e.sentenceId)).toEqual(["a", "b", "c"])
    expect(playable(DETAIL, "japanese").map((e) => e.sentenceId)).toEqual(["a"])
    expect(playable(null, "bilingual")).toEqual([])
  })

  it("starts from a sentence, or the next passage with audio", () => {
    expect(pointFromSentence(DETAIL, "bilingual", "b")).toEqual({ index: 2, sentenceIndex: 0 })
    expect(pointFromSentence(DETAIL, "japanese", "b")).toBeNull()
    expect(pointFromSentence(DETAIL, "english", "c")).toEqual({ index: 2, sentenceIndex: 0 })
    expect(pointFromSentence(DETAIL, "bilingual", "missing")).toBeNull()
  })

  it("seeks to a sentence inside a passage and steps across passages", () => {
    const passage = entry("p1", "en", true, ["x", "y", "z"])
    const detail: AudioDetail = { ...DETAIL, playlist: [passage, entry("p2", "en", true, ["w"])] }
    expect(pointFromSentence(detail, "english", "y")).toEqual({ index: 0, sentenceIndex: 1 })
    expect(startOf(passage, 2)).toBe(2000)
    expect(sentenceAt(passage, 0)).toBe(0)
    expect(sentenceAt(passage, 1500)).toBe(1)
    expect(sentenceAt(passage, 9999)).toBe(2)
    const list = playable(detail, "english")
    expect(step(list, { index: 0, sentenceIndex: 2 }, 1)).toEqual({ index: 1, sentenceIndex: 0 })
    expect(step(list, { index: 1, sentenceIndex: 0 }, -1)).toEqual({ index: 0, sentenceIndex: 2 })
    expect(step(list, { index: 1, sentenceIndex: 0 }, 1)).toBeNull()
  })

  it("persists only supported speeds", () => {
    const storage = memoryStorage()
    expect(readSpeed(storage)).toBe(1)
    writeSpeed(storage, 1.5)
    expect(readSpeed(storage)).toBe(1.5)
    writeSpeed(storage, 9)
    expect(readSpeed(storage)).toBe(1)
  })

  it("has every player string in both languages", () => {
    for (const key of Object.keys(en).filter((name) => name.startsWith("audio"))) {
      expect((ja as Record<string, string>)[key]).toBeTruthy()
    }
  })
})

describe("player markup", () => {
  it("renders controls disabled until audio exists", () => {
    const html = renderToStaticMarkup(
      createElement(AudioPlayer, {
        bridge: fakeBridge(),
        paperId: "p1",
        view: "bilingual",
        request: null,
        onPosition: () => undefined,
        onNotice: () => undefined,
        t,
      }),
    )
    expect(html).toContain('aria-label="読み上げ"')
    expect(html).toContain("音声はまだありません")
    expect(html).toMatch(/aria-label="再生"[^>]*disabled|disabled[^>]*aria-label="再生"/u)
    expect(html).toContain("MP3を書き出す")
  })

  it("marks the sentence being read and offers read-from-here", () => {
    const html = renderToStaticMarkup(
      createElement(SentencePair, {
        block: { kind: "sentence", id: "a", role: "body", en: "Hello.", ja: "こんにちは。" },
        view: "bilingual",
        t,
        playing: "ja",
        onPlay: () => undefined,
      }),
    )
    expect(html).toContain('data-playing="ja"')
    expect(html).toContain('aria-label="ここから読み上げ"')
    const plain = renderToStaticMarkup(
      createElement(SentencePair, {
        block: { kind: "sentence", id: "a", role: "body", en: "Hello.", ja: "こんにちは。" },
        view: "bilingual",
        t,
      }),
    )
    expect(plain).not.toContain("data-playing")
    expect(plain).not.toContain("pr-sentence-play")
  })
})
