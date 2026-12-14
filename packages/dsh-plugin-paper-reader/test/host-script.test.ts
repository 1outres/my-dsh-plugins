import { afterEach, describe, expect, it } from "vitest"
import { AudioCoordinator, type ScriptPort } from "../src/host/audio/coordinator"
import { parseScripts, scriptUserMessage } from "../src/host/audio/script"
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

describe("parseScripts", () => {
  const inputs = [
    { id: "k1", lang: "en" as const, parts: ["It takes 3.3 μs.", "p99 rises."] },
    { id: "k2", lang: "ja" as const, parts: ["2倍になる。"] },
  ]
  it("keeps passages with one spoken sentence per written one", () => {
    const reply = `Here:\n{"passages":[{"id":"k1","parts":["It takes 3.3 microseconds.","P ninety-nine rises."]},{"id":"k2","parts":["二倍になる。","extra"]}]}`
    const scripts = parseScripts(reply, inputs)
    expect(scripts.get("k1")).toEqual(["It takes 3.3 microseconds.", "P ninety-nine rises."])
    expect(scripts.has("k2")).toBe(false)
    expect(JSON.parse(scriptUserMessage(inputs)).passages[0].lang).toBe("en")
  })
})

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function settled(audio: AudioCoordinator): Promise<AudioDetail> {
  for (let i = 0; i < 200; i++) {
    const detail = await audio.detail("p1")
    if (detail.progress.status !== "running" && detail.progress.status !== "queued") return detail
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error("did not settle")
}

describe("reading scripts in audio generation", () => {
  it("speaks the script, and remakes clips when the script writer changes", async () => {
    const dir = await tempDir()
    cleanups.push(dir.cleanup)
    const store = await openStore(dir.path, new FakeClock())
    await store.create(
      makeRecord({
        id: "p1",
        sections: [
          makeSection("s", "abstract", "Abstract", 0, [
            sentence("a", "It takes 3.3 μs.", "3.3 μs かかる。"),
            sentence("b", "p99 rises.", "p99 が上がる。"),
          ]),
        ],
      }),
    )
    let writer = "opus"
    const requests: number[] = []
    const script: ScriptPort = {
      id: () => writer,
      write: async (inputs) => {
        requests.push(inputs.length)
        return new Map(
          inputs.map((input) => [input.id, input.parts.map((part) => `[${writer}] ${part}`)]),
        )
      },
    }
    const tts = new FakeTts()
    const audio = new AudioCoordinator({
      store,
      root: dir.path,
      tts,
      script,
      settings: { batchSize: () => 8, autoGenerate: () => false, gapMs: 250, retryDelayMs: 1 },
    })
    cleanups.push(async () => audio.dispose())
    await audio.generate("p1")
    expect((await settled(audio)).progress.status).toBe("complete")
    expect(requests).toEqual([2])
    expect(tts.calls[0]?.items[0]).toMatchObject({
      text: "[opus] It takes 3.3 μs. [opus] p99 rises.",
      parts: ["[opus] It takes 3.3 μs.", "[opus] p99 rises."],
    })
    writer = "none"
    expect((await audio.detail("p1")).progress.ready).toBe(0)
    await audio.generate("p1")
    await settled(audio)
    expect(requests).toEqual([2])
    expect(tts.calls.at(-1)?.items[0]?.text).toBe("3.3 μs かかる。p99 が上がる。")
  })

  it("reads the written text when the script writer fails", async () => {
    const dir = await tempDir()
    cleanups.push(dir.cleanup)
    const store = await openStore(dir.path, new FakeClock())
    await store.create(
      makeRecord({
        id: "p1",
        sections: [makeSection("s", "abstract", "Abstract", 0, [sentence("a", "Hello.", null)])],
      }),
    )
    const tts = new FakeTts()
    const audio = new AudioCoordinator({
      store,
      root: dir.path,
      tts,
      script: { id: () => "opus", write: async () => Promise.reject(new Error("offline")) },
      settings: { batchSize: () => 8, autoGenerate: () => false, gapMs: 250, retryDelayMs: 1 },
    })
    cleanups.push(async () => audio.dispose())
    await audio.generate("p1")
    expect((await settled(audio)).progress.status).toBe("complete")
    expect(tts.calls[0]?.items[0]?.text).toBe("Hello.")
  })
})
