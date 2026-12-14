import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { AudioCoordinator, planBatches, wantedClips } from "../src/host/audio/coordinator"
import { speechText } from "../src/host/audio/speech-text"
import type { AudioDetail } from "../src/shared/audio"
import {
  FakeClock,
  FakeTts,
  makeRecord,
  makeSection,
  openStore,
  sentence,
  tempDir,
} from "./host-support"

describe("speechText", () => {
  it("drops numeric and author-year citations without rewording", () => {
    expect(speechText("Attention has been used before [12, 15].", "en")).toBe(
      "Attention has been used before.",
    )
    expect(speechText("RNNs dominate (Bahdanau et al., 2014; Cho et al., 2014) today.", "en")).toBe(
      "RNNs dominate today.",
    )
    expect(speechText("It is related [Wu et al. 2012; Rubinstein 2014].", "en")).toBe(
      "It is related.",
    )
    expect(speechText("We train for 3.5 days on 8 GPUs, e.g. P100s.", "en")).toBe(
      "We train for 3.5 days on 8 GPUs, e.g. P100s.",
    )
  })

  it("drops inline math and note marks", () => {
    expect(speechText("We scale by $1/\\sqrt{d_k}$ here.∗", "en")).toBe("We scale by here.")
  })

  it("drops the English gloss of a translated term but keeps English names", () => {
    expect(speechText("自己注意（self-attention）を用いる Transformer を提案する[3]。", "ja")).toBe(
      "自己注意を用いる Transformer を提案する。",
    )
    expect(speechText("系列変換(sequence transduction)モデル", "ja")).toBe("系列変換モデル")
    expect(speechText("BLEU は（BLEU 28.4）である。", "ja")).toBe("BLEU は（BLEU 28.4）である。")
  })

  it("returns null when nothing is speakable", () => {
    expect(speechText(null, "ja")).toBeNull()
    expect(speechText("[3]", "en")).toBeNull()
  })
})

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function setup(options: { autoGenerate?: boolean; maxRetries?: number } = {}) {
  const dir = await tempDir()
  cleanups.push(dir.cleanup)
  const clock = new FakeClock()
  const store = await openStore(dir.path, clock)
  const record = makeRecord({
    id: "paper-1",
    sections: [
      makeSection("s-abs", "abstract", "Abstract", 0, [
        sentence("a1", "We propose the Transformer [1].", "我々は Transformer を提案する[1]。"),
        sentence("a2", "It is fast.", null),
      ]),
      makeSection("s-ref", "references", "References", 1, [
        sentence("r1", "Not spoken.", "読まない。"),
      ]),
    ],
  })
  await store.create(record)
  const tts = new FakeTts()
  const audio = new AudioCoordinator({
    store,
    root: dir.path,
    tts,
    settings: {
      batchSize: () => 8,
      autoGenerate: () => options.autoGenerate ?? false,
      gapMs: 300,
      retryDelayMs: 1,
      maxUnavailableRetries: options.maxRetries ?? 5,
    },
  })
  cleanups.push(async () => audio.dispose())
  return { dir: dir.path, store, tts, audio, record }
}

async function settled(audio: AudioCoordinator, paperId: string): Promise<AudioDetail> {
  for (let i = 0; i < 200; i++) {
    const detail = await audio.detail(paperId)
    if (detail.progress.status !== "running" && detail.progress.status !== "queued") return detail
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error("audio generation did not settle")
}

describe("AudioCoordinator", () => {
  it("reads passages, English then Japanese, skipping references and untranslated text", async () => {
    const { record } = await setup()
    expect(
      wantedClips(record).map(
        (clip) => `${clip.sentenceId}:${clip.lang}:${clip.text}:${clip.sentenceIds.join("+")}`,
      ),
    ).toEqual([
      "p-a1:en:We propose the Transformer. It is fast.:a1+a2",
      "p-a1:ja:我々は Transformer を提案する。:a1",
    ])
  })

  it("generates all English clips first, then Japanese, and caches them", async () => {
    const { tts, audio, dir } = await setup()
    await audio.generate("paper-1")
    const detail = await settled(audio, "paper-1")
    expect(tts.calls.map((call) => call.lang)).toEqual(["en", "ja"])
    expect(detail.progress).toMatchObject({ status: "complete", total: 2, ready: 2, failed: 0 })
    expect(tts.calls[0]?.items[0]?.parts).toEqual(["We propose the Transformer.", "It is fast."])
    expect(detail.playlist[0]).toMatchObject({ sentenceIds: ["a1", "a2"] })
    expect(detail.playlist[0]?.timings?.[0]).toBe(0)
    expect(detail.playlist[0]?.timings?.[1]).toBeGreaterThan(0)
    const clip = await audio.clip("paper-1", "p-a1", "ja")
    expect(Buffer.from(clip.dataBase64, "base64").toString()).toBe(
      "ja:我々は Transformer を提案する。",
    )
    const manifest = JSON.parse(
      await readFile(join(dir, ".paper-reader/audio/paper-1/manifest.json"), "utf8"),
    )
    expect(Object.keys(manifest.clips).sort()).toEqual(["p-a1:en", "p-a1:ja"])

    await audio.generate("paper-1")
    await settled(audio, "paper-1")
    expect(tts.calls).toHaveLength(2)
  })

  it("regenerates a clip whose text or engine changed", async () => {
    const { tts, audio, store } = await setup()
    await audio.generate("paper-1")
    await settled(audio, "paper-1")
    await store.update("paper-1", (record) => ({
      ...record,
      sections: record.sections.map((section) => ({
        ...section,
        blocks: section.blocks.map((block) =>
          block.kind === "sentence" && block.id === "a2" ? { ...block, ja: "それは速い。" } : block,
        ),
      })),
    }))
    tts.engines.en = "other-engine"
    await audio.health()
    // Both passages are stale: English for the engine, Japanese for its new sentence.
    expect((await audio.detail("paper-1")).progress).toMatchObject({ ready: 0, total: 2 })
    await audio.generate("paper-1")
    const detail = await settled(audio, "paper-1")
    expect(detail.progress).toMatchObject({ status: "complete", ready: 2 })
    expect(tts.calls.slice(2).map((call) => `${call.lang}:${call.items[0]?.text}`)).toEqual([
      "en:We propose the Transformer. It is fast.",
      "ja:我々は Transformer を提案する。それは速い。",
    ])
  })

  it("generates both languages in reading order when one model speaks both", async () => {
    const { tts, audio } = await setup()
    tts.worker = { en: "shared", ja: "shared" }
    await audio.generate("paper-1")
    await settled(audio, "paper-1")
    // batch size 8 covers both sentences: English for a1 and a2, then Japanese for a1.
    expect(
      tts.calls.map((call) => `${call.lang}:${call.items.map((item) => item.id).join(",")}`),
    ).toEqual(["en:p-a1", "ja:p-a1"])
  })

  it("plans interleaved batches sentence group by sentence group", async () => {
    const wanted = (id: string, lang: "en" | "ja") => ({
      sentenceId: id,
      sentenceIds: [id],
      parts: [id],
      sectionId: "s",
      lang,
      text: id,
      key: id + lang,
    })
    const todo = [
      wanted("a", "en"),
      wanted("a", "ja"),
      wanted("b", "en"),
      wanted("b", "ja"),
      wanted("c", "en"),
    ]
    const ids = (batches: ReturnType<typeof planBatches>) =>
      batches.map((batch) => batch.map((item) => `${item.sentenceId}${item.lang}`).join(","))
    expect(ids(planBatches(todo, 2, true))).toEqual(["aen,ben", "aja,bja", "cen"])
    expect(ids(planBatches(todo, 2, false))).toEqual(["aen,ben", "cen", "aja,bja"])
  })

  it("resumes a partly generated paper after a restart", async () => {
    const { tts, audio, store, dir } = await setup()
    tts.fail = (_item, lang) => (lang === "ja" ? "stopped" : null)
    await audio.generate("paper-1")
    await settled(audio, "paper-1")
    await store.update("paper-1", (record) => ({
      ...record,
      translation: { ...record.translation, status: "complete" },
    }))
    audio.dispose()
    tts.fail = () => null
    const again = new AudioCoordinator({
      store,
      root: dir,
      tts,
      settings: { batchSize: () => 8, autoGenerate: () => true, gapMs: 300 },
    })
    cleanups.push(async () => again.dispose())
    await again.resume()
    expect((await settled(again, "paper-1")).progress.status).toBe("complete")
  })

  it("records failed clips and retries them on the next generation", async () => {
    const { tts, audio } = await setup()
    tts.fail = (item, lang) => (item.id === "p-a1" && lang === "en" ? "engine crashed" : null)
    await audio.generate("paper-1")
    let detail = await settled(audio, "paper-1")
    expect(detail.progress).toMatchObject({ status: "partial", ready: 1, failed: 1 })
    expect(detail.playlist.find((entry) => entry.lang === "en")?.error).toBe("engine crashed")
    tts.fail = () => null
    await audio.generate("paper-1")
    detail = await settled(audio, "paper-1")
    expect(detail.progress).toMatchObject({ status: "complete", failed: 0 })
  })

  it("waits for a crashed server to come back and continues", async () => {
    const { tts, audio } = await setup()
    tts.downFor = 3
    await audio.generate("paper-1")
    const detail = await settled(audio, "paper-1")
    expect(detail.progress).toMatchObject({ status: "complete", ready: 2, error: null })
  })

  it("stops with an error when the server stays down", async () => {
    const { tts, audio } = await setup({ maxRetries: 2 })
    tts.downFor = 100
    await audio.generate("paper-1")
    const detail = await settled(audio, "paper-1")
    expect(detail.progress.status).toBe("error")
    expect(detail.progress.error).toContain("fetch failed")
  })

  it("reports an unavailable server as an error without marking clips failed", async () => {
    const { tts, audio } = await setup()
    tts.healthy = false
    await audio.generate("paper-1")
    const detail = await settled(audio, "paper-1")
    expect(detail.progress.status).toBe("error")
    expect(detail.progress.error).toContain("connection refused")
    expect(detail.progress.failed).toBe(0)
  })

  it("starts automatically when a translation completes", async () => {
    const { tts, audio, store } = await setup({ autoGenerate: true })
    await store.update("paper-1", (record) => ({
      ...record,
      translation: { ...record.translation, status: "complete" },
    }))
    await settled(audio, "paper-1")
    await new Promise((resolve) => setTimeout(resolve, 20))
    const detail = await settled(audio, "paper-1")
    expect(detail.progress.status).toBe("complete")
    expect(tts.calls.length).toBeGreaterThan(0)
  })

  it("exports an MP3 next to the Markdown in the chosen reading order", async () => {
    const { tts, audio, dir } = await setup()
    await expect(audio.exportMp3("paper-1", "bilingual")).rejects.toMatchObject({
      code: "audio_not_ready",
    })
    await audio.generate("paper-1")
    await settled(audio, "paper-1")
    const bilingual = await audio.exportMp3("paper-1", "bilingual")
    expect(bilingual.path.startsWith(dir)).toBe(true)
    expect(bilingual.path.endsWith(".mp3")).toBe(true)
    expect(bilingual).toMatchObject({ clips: 2, missing: 0 })
    const japanese = await audio.exportMp3("paper-1", "japanese")
    expect(japanese.path.endsWith(".ja.mp3")).toBe(true)
    expect(japanese.clips).toBe(1)
    expect(tts.concats[0]?.inputs).toHaveLength(2)
  })
})

describe("passages", () => {
  it("splits at limits, figures and captions, and estimates sentence starts", async () => {
    const { sentenceTimings, PASSAGE_LIMIT } = await import("../src/host/audio/coordinator")
    const long = "word ".repeat(Math.ceil(PASSAGE_LIMIT.en / 5) - 2).trim()
    const record = makeRecord({
      id: "p2",
      sections: [
        makeSection("s", "results", "Results", 0, [
          sentence("x1", "First short sentence.", "一つ目。"),
          sentence("x2", long, "二つ目。"),
          { kind: "equation", id: "e1", text: "a=b", format: "text" },
          sentence("x3", "After the equation.", "式の後。"),
          {
            kind: "sentence",
            id: "c1",
            role: "caption",
            en: "Figure 1: A caption.",
            ja: "図1: 説明。",
          },
        ]),
      ],
    })
    const en = wantedClips(record).filter((clip) => clip.lang === "en")
    expect(en.map((clip) => clip.sentenceIds.join("+"))).toEqual(["x1", "x2", "x3", "c1"])
    expect(sentenceTimings(["aaaa", "bbbbbbbb"], 1200)).toEqual([0, 480])
    expect(sentenceTimings(["a", "b"], 1000, [0, 700])).toEqual([0, 700])
  })
})
