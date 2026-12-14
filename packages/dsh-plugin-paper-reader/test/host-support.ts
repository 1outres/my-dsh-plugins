import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { GenerateOptions, StreamChunk } from "@deepseek-ai/dsh-llm"
import type { LlmPort } from "../src/host/contract"
import { emptyMemo } from "../src/host/memo"
import { JsonPaperStore } from "../src/host/store"
import { newTimer } from "../src/host/timer"
import type {
  PaperBlock,
  PaperReaderRecord,
  PaperReference,
  PaperSection,
  SectionBucket,
} from "../src/shared/model"

/** Deterministic mutable clock. */
export class FakeClock {
  value: number
  constructor(value = 1_700_000_000_000) {
    this.value = value
  }
  now = (): number => this.value
  advance(ms: number): void {
    this.value += ms
  }
}

export async function tempDir(): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const path = await mkdtemp(join(tmpdir(), "paper-reader-test-"))
  return { path, cleanup: () => rm(path, { recursive: true, force: true }) }
}

export function sentence(id: string, en: string, ja: string | null = null): PaperBlock {
  return { kind: "sentence", id, role: "body", en, ja }
}

export function makeSection(
  id: string,
  bucket: SectionBucket,
  originalHeading: string,
  sourceOrder: number,
  blocks: readonly PaperBlock[],
  referenceIds: readonly string[] = [],
): PaperSection {
  return { id, bucket, originalHeading, sourceOrder, blocks, referenceIds }
}

export function makeRecord(
  overrides: Partial<{
    id: string
    title: string
    sections: readonly PaperSection[]
    references: readonly PaperReference[]
    url: string
    path: string
    now: number
  }> = {},
): PaperReaderRecord {
  const now = overrides.now ?? 1_700_000_000_000
  const sections = overrides.sections ?? [
    makeSection("sec000001", "abstract", "Abstract", 0, [
      sentence("s000001", "We study reading."),
      sentence("s000002", "It works."),
    ]),
  ]
  let total = 0
  let completed = 0
  for (const section of sections) {
    for (const block of section.blocks) {
      if (block.kind === "sentence") {
        total++
        if (block.ja !== null) completed++
      }
    }
  }
  return {
    recordVersion: 1,
    revision: 0,
    summary: {
      id: overrides.id ?? "11111111-2222-3333-4444-555555555555",
      title: overrides.title ?? "Sentence Aligned Reading",
      authors: ["Yoichi Ochiai", "Jane Smith"],
      year: 2024,
      doi: null,
      arxivId: null,
      source:
        overrides.path !== undefined
          ? { kind: "pdf-path", path: overrides.path }
          : {
              kind: "url",
              url: overrides.url ?? "https://example.org/paper",
              resolvedUrl: overrides.url ?? "https://example.org/paper",
            },
      markdownPath: null,
      createdAt: now,
      updatedAt: now,
    },
    sections,
    references: overrides.references ?? [],
    translation: {
      status: "idle",
      total,
      completed,
      attempt: 0,
      provider: null,
      model: null,
      error: null,
      updatedAt: now,
      nextRetryAt: null,
    },
    memo: emptyMemo(now),
    timer: newTimer(60, now),
  }
}

export async function openStore(root: string, clock: FakeClock): Promise<JsonPaperStore> {
  const store = new JsonPaperStore(root, clock)
  await store.initialize()
  return store
}

export type LlmReply =
  | { readonly text: string; readonly finish?: StreamChunk & { type: "finish" } }
  | { readonly throw: Error }

/** Fake ctx.llm: records every request and replies through `reply`. */
export class FakeLlm implements LlmPort {
  readonly requests: GenerateOptions[] = []
  reply: (
    request: GenerateOptions,
    batch: { id: string; en: string }[],
  ) => LlmReply | Promise<LlmReply>

  constructor(reply?: FakeLlm["reply"]) {
    this.reply =
      reply ??
      ((_request, batch) => ({
        text: JSON.stringify(batch.map((item) => ({ id: item.id, ja: `訳${item.id}` }))),
      }))
  }

  stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    const reply = this.reply
    return (async function* () {
      const message = options.messages[0]
      const content = message !== undefined && "content" in message ? message.content : []
      const text = Array.isArray(content)
        ? content.map((block) => ("text" in block ? String(block.text) : "")).join("")
        : ""
      const json = text.slice(text.indexOf("["))
      let batch: { id: string; en: string }[] = []
      try {
        batch = JSON.parse(json) as { id: string; en: string }[]
      } catch {
        batch = []
      }
      const result = await reply(options, batch)
      if ("throw" in result) throw result.throw
      yield { type: "block-start", index: 0, blockType: "text" }
      yield { type: "text-delta", index: 0, text: result.text }
      yield { type: "block-end", index: 0, block: { type: "text", text: result.text } }
      yield result.finish ?? { type: "finish", reason: { kind: "stop" } }
    })()
  }
}

export interface PdfTextLine {
  readonly text: string
  readonly x: number
  readonly y: number
  readonly size?: number
  readonly bold?: boolean
}

/** Build a tiny valid text PDF (Helvetica / Helvetica-Bold) without binary fixtures. */
export function makePdf(
  pages: readonly (readonly PdfTextLine[])[],
  info: { title?: string; author?: string } = {},
): Uint8Array {
  const escapePdf = (value: string): string => value.replace(/[\\()]/gu, (char) => `\\${char}`)
  const objects: string[] = []
  const pageIds = pages.map((_page, index) => 3 + index * 2)
  const fontRegular = 3 + pages.length * 2
  const fontBold = fontRegular + 1
  const infoId = fontBold + 1
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>"
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`
  pages.forEach((lines, index) => {
    const pageId = pageIds[index] ?? 0
    const stream = lines
      .map(
        (line) =>
          `BT /${line.bold === true ? "F2" : "F1"} ${line.size ?? 10} Tf ${line.x} ${line.y} Td (${escapePdf(line.text)}) Tj ET`,
      )
      .join("\n")
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${pageId + 1} 0 R >>`
    objects[pageId + 1] =
      `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`
  })
  objects[fontRegular] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
  objects[fontBold] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>"
  objects[infoId] =
    `<< ${info.title === undefined ? "" : `/Title (${escapePdf(info.title)})`} ${info.author === undefined ? "" : `/Author (${escapePdf(info.author)})`} >>`
  let body = "%PDF-1.4\n"
  const offsets: number[] = []
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = Buffer.byteLength(body, "latin1")
    body += `${id} 0 obj\n${objects[id]}\nendobj\n`
  }
  const xref = Buffer.byteLength(body, "latin1")
  body += `xref\n0 ${objects.length}\n0000000000 65535 f \n`
  for (let id = 1; id < objects.length; id++) {
    body += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`
  }
  body += `trailer\n<< /Size ${objects.length} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new Uint8Array(Buffer.from(body, "latin1"))
}

import { createPaperReaderApi } from "../src/host/api"
import { AudioCoordinator } from "../src/host/audio/coordinator"
import {
  type SynthesisRequestItem,
  type SynthesisResultItem,
  type TtsPort,
  TtsUnavailableError,
} from "../src/host/audio/tts-client"
import type { AudioLang, TtsHealth } from "../src/shared/audio"

/** In-memory paper-tts server: records every call; `fail` decides per item. */
export class FakeTts implements TtsPort {
  readonly calls: { lang: AudioLang; items: readonly SynthesisRequestItem[] }[] = []
  readonly concats: { inputs: readonly string[]; output: string }[] = []
  healthy = true
  engines = { en: "drama3", ja: "drama3-japanese" }
  worker: { en?: string; ja?: string } = {}
  fail: (item: SynthesisRequestItem, lang: AudioLang) => string | null = () => null
  /** Synthesis calls that fail as if the server were down. */
  downFor = 0

  async health(): Promise<TtsHealth> {
    return {
      ok: this.healthy,
      url: "http://tts.test",
      engines: {
        en: { id: this.engines.en, voice: "narrator", loaded: false, worker: this.worker.en },
        ja: { id: this.engines.ja, voice: "narrator", loaded: false, worker: this.worker.ja },
      },
      error: this.healthy ? null : "connection refused",
    }
  }

  async synthesize(
    lang: AudioLang,
    items: readonly SynthesisRequestItem[],
  ): Promise<readonly SynthesisResultItem[]> {
    if (this.downFor > 0) {
      this.downFor--
      throw new TtsUnavailableError("fetch failed")
    }
    this.calls.push({ lang, items })
    return items.map((item) => {
      const error = this.fail(item, lang)
      return error === null
        ? {
            id: item.id,
            ok: true as const,
            audio: new TextEncoder().encode(`${lang}:${item.text}`),
            durationMs: item.text.length * 10,
            engine: this.engines[lang],
            voice: "narrator",
          }
        : { id: item.id, ok: false as const, error }
    })
  }

  async concat(inputs: readonly string[], output: string): Promise<{ durationMs: number }> {
    this.concats.push({ inputs, output })
    return { durationMs: inputs.length * 1000 }
  }
}

import type { SearchPort } from "../src/host/contract"
import { extractPdf } from "../src/host/extract/pdf"
import type { FetchedSource } from "../src/host/fetch"
import { PaperOpener } from "../src/host/open"
import type { SourceDocument } from "../src/host/parse/document"
import { PaperReaderService } from "../src/host/service"
import { TimerScheduler } from "../src/host/timer"
import { TranslationCoordinator } from "../src/host/translate/worker"

const PROSE = "This is a complete sentence of body text for testing."

/** A small source document with all bucket-relevant sections. */
export function sampleDocument(): SourceDocument {
  return {
    metadata: {
      title: "Sample Paper",
      authors: ["Jane Smith"],
      year: 2023,
      doi: null,
      arxivId: null,
    },
    blocks: [
      { kind: "heading", text: "Abstract" },
      { kind: "paragraph", text: `${PROSE} Second abstract sentence.` },
      { kind: "heading", text: "1 Introduction" },
      { kind: "paragraph", text: PROSE },
      { kind: "heading", text: "5. User Study" },
      { kind: "paragraph", text: PROSE },
      { kind: "equation", text: "x = y", format: "text" },
      { kind: "heading", text: "References" },
      { kind: "paragraph", text: "[1] A. Author. First reference. 2020." },
    ],
  }
}

/** Fully wired Host application with fakes for network and LLM. */
export async function createHarness(
  root: string,
  options: { fetched?: (url: string) => Promise<FetchedSource>; search?: SearchPort } = {},
) {
  const clock = new FakeClock()
  const store = await openStore(root, clock)
  const llm = new FakeLlm()
  const translation = new TranslationCoordinator({
    store,
    llm,
    clock,
    settings: {
      route: () => ({ provider: "deepseek", model: "deepseek-chat" }),
      batchSize: () => 12,
      concurrency: 2,
      timeoutMs: 10_000,
    },
    sleep: async () => {},
  })
  const expired: number[] = []
  const timers = new TimerScheduler(store, clock, { expired: (_id, seq) => expired.push(seq) })
  let counter = 0
  const opener = new PaperOpener({
    store,
    clock,
    ids: { next: () => `00000000-0000-0000-0000-${String(++counter).padStart(12, "0")}` },
    fetchPaper:
      options.fetched ??
      (async (url) => ({
        document: sampleDocument(),
        bytes: new TextEncoder().encode("<html></html>"),
        extension: "html",
        resolvedUrl: url,
      })),
    extractPdf,
    classify: () => undefined,
    timerMinutes: () => 60,
  })
  const service = new PaperReaderService({
    store,
    clock,
    opener,
    search: options.search ?? { search: async () => [] },
    translation,
    timers,
  })
  const tts = new FakeTts()
  const audio = new AudioCoordinator({
    store,
    root,
    tts,
    settings: { batchSize: () => 2, autoGenerate: () => false, gapMs: 300 },
  })
  const api = createPaperReaderApi(service, audio)
  return { clock, store, llm, translation, timers, opener, service, api, expired, tts, audio }
}

/** A minimal multi-section PDF accepted by the extractor. */
export function samplePdf(): Uint8Array {
  return makePdf(
    [
      [
        { text: "Abstract", x: 60, y: 720, size: 12, bold: true },
        { text: "We present a reader that aligns English and Japanese sentences.", x: 60, y: 700 },
        { text: "1 Introduction", x: 60, y: 660, size: 12, bold: true },
        {
          text: "Reading academic papers in a second language is slow for many people.",
          x: 60,
          y: 640,
        },
        { text: "References", x: 60, y: 600, size: 12, bold: true },
        { text: "[1] A. Author. A study of reading. 2020.", x: 60, y: 580 },
      ],
    ],
    { title: "Local Paper" },
  )
}
