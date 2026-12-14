import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { canonicalUrl } from "../src/host/open"
import { MAX_PDF_UPLOAD_BYTES } from "../src/shared/model"
import { createHarness, samplePdf, tempDir } from "./host-support"

describe("PaperReaderService", () => {
  let dir: Awaited<ReturnType<typeof tempDir>>
  beforeEach(async () => {
    dir = await tempDir()
  })
  afterEach(async () => {
    await dir.cleanup()
  })

  it("opens a local PDF, creates empty memo/timer, translates in the background, and dedupes", async () => {
    const harness = await createHarness(dir.path)
    const path = join(dir.path, "paper.pdf")
    await writeFile(path, samplePdf())
    const opened = await harness.service.open({ kind: "path", path })
    expect(opened.created).toBe(true)
    const record = opened.record
    expect(record.summary).toMatchObject({
      title: "Local Paper",
      source: { kind: "pdf-path", path },
    })
    expect(record.memo.q1.text).toBe("")
    expect(record.timer).toMatchObject({ status: "idle", durationMs: 3_600_000 })
    expect(record.references).toHaveLength(1)
    await harness.translation.whenIdle()
    expect(harness.store.get(record.summary.id)?.translation).toMatchObject({
      status: "complete",
      completed: 2,
      total: 2,
    })

    const memo = await harness.service.saveMemo(record.summary.id, 0, {
      ...record.memo,
      q1: { text: "my answer", referenceIds: [] },
    })
    const again = await harness.service.open({ kind: "path", path: `${dir.path}/./paper.pdf` })
    expect(again.created).toBe(false)
    expect(again.record.summary.id).toBe(record.summary.id)
    expect(again.record.memo).toEqual(memo)
  })

  it("rejects relative or non-PDF paths and non-PDF bytes", async () => {
    const harness = await createHarness(dir.path)
    await expect(harness.service.open({ kind: "path", path: "paper.pdf" })).rejects.toMatchObject({
      code: "invalid_input",
    })
    const fake = join(dir.path, "fake.pdf")
    await writeFile(fake, "not a pdf")
    await expect(harness.service.open({ kind: "path", path: fake })).rejects.toMatchObject({
      code: "invalid_input",
    })
  })

  it("dedupes URL opens by canonical arXiv identity and concurrent requests", async () => {
    let fetches = 0
    const harness = await createHarness(dir.path, {
      fetched: async (url) => {
        fetches++
        const { sampleDocument } = await import("./host-support")
        return {
          document: sampleDocument(),
          bytes: new Uint8Array([1]),
          extension: "html",
          resolvedUrl: url,
        }
      },
    })
    expect(canonicalUrl("https://arxiv.org/pdf/1706.03762.pdf")).toBe(
      "https://arxiv.org/abs/1706.03762",
    )
    const [a, b] = await Promise.all([
      harness.service.open({ kind: "url", url: "https://arxiv.org/abs/1706.03762" }),
      harness.service.open({ kind: "url", url: "https://arxiv.org/pdf/1706.03762" }),
    ])
    expect(a.record.summary.id).toBe(b.record.summary.id)
    expect(fetches).toBe(1)
    expect(await readFile(harness.store.sourcePath(a.record.summary.id, "html"))).toBeDefined()
    await harness.translation.whenIdle()
  })

  it("validates uploads: base64, size, PDF magic, and SHA-256 dedupe", async () => {
    const harness = await createHarness(dir.path)
    const data = Buffer.from(samplePdf()).toString("base64")
    const first = await harness.service.uploadPdf({
      fileName: "../../evil/paper.pdf",
      dataBase64: data,
    })
    expect(first.record.summary.source).toEqual({ kind: "upload", fileName: "paper.pdf" })
    const second = await harness.service.uploadPdf({ fileName: "copy.pdf", dataBase64: data })
    expect(second.record.summary.id).toBe(first.record.summary.id)
    await expect(
      harness.service.uploadPdf({ fileName: "a.pdf", dataBase64: "@@@" }),
    ).rejects.toMatchObject({ code: "invalid_input" })
    await expect(
      harness.service.uploadPdf({
        fileName: "a.pdf",
        dataBase64: Buffer.from("hello").toString("base64"),
      }),
    ).rejects.toMatchObject({ code: "invalid_input" })
    const tooLarge = "A".repeat(Math.ceil(((MAX_PDF_UPLOAD_BYTES + 3) * 4) / 3 / 4) * 4)
    await expect(
      harness.service.uploadPdf({ fileName: "a.pdf", dataBase64: tooLarge }),
    ).rejects.toMatchObject({ code: "upload_too_large" })
    await harness.translation.whenIdle()
  })

  it("exports Markdown atomically and records the path", async () => {
    const harness = await createHarness(dir.path)
    const { record } = await harness.service.open({ kind: "url", url: "https://example.org/p" })
    await harness.translation.whenIdle()
    const exported = await harness.service.exportMarkdown(record.summary.id)
    expect(exported.path).toBe(join(dir.path, "2023_smith_sample-paper.md"))
    const text = await readFile(exported.path, "utf8")
    expect(text).toContain("## 概要（原文: Abstract）")
    expect(text).toContain("## 実験（原文: 5. User Study）")
    expect(harness.store.get(record.summary.id)?.summary.markdownPath).toBe(exported.path)
  })

  it("validates search input and section lookups", async () => {
    const harness = await createHarness(dir.path)
    await expect(harness.service.search("", 5)).rejects.toMatchObject({ code: "invalid_input" })
    await expect(harness.service.search("x".repeat(301), 5)).rejects.toMatchObject({
      code: "invalid_input",
    })
    await expect(harness.service.search("ok", 9)).rejects.toMatchObject({ code: "invalid_input" })
    expect(() => harness.service.detail("missing")).toThrowError(
      expect.objectContaining({ code: "paper_not_found" }),
    )
    const { record } = await harness.service.open({ kind: "url", url: "https://example.org/p" })
    expect(() => harness.service.section(record.summary.id, "nope")).toThrowError(
      expect.objectContaining({ code: "section_not_found" }),
    )
    const detail = harness.service.detail(record.summary.id)
    expect(detail.sections.map((section) => section.bucket)).toEqual([
      "abstract",
      "results",
      "introduction",
      "references",
    ])
    expect(detail.sections[0]).not.toHaveProperty("blocks")
    await harness.translation.whenIdle()
  })
})

describe("reextract", () => {
  it("replaces the text from the saved PDF, keeps the memo and restarts translation", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises")
    const { tmpdir } = await import("node:os")
    const { join } = await import("node:path")
    const { createHarness } = await import("./host-support")
    const { atomicWrite } = await import("../src/host/paths")
    const root = await mkdtemp(join(tmpdir(), "pr-reextract-"))
    try {
      const harness = await createHarness(root)
      const opened = await harness.service.open({ kind: "url", url: "https://example.org/p" })
      const id = opened.record.summary.id
      const { samplePdf } = await import("./host-support")
      await atomicWrite(harness.store.sourcePath(id, "pdf"), samplePdf())
      const summary = await harness.service.reextract(id)
      expect(summary.id).toBe(id)
      const record = harness.store.get(id)
      expect(record?.translation.completed).toBe(0)
      expect(record?.memo).toEqual(opened.record.memo)
      harness.translation.dispose()
      harness.timers.dispose()
      harness.audio.dispose()
      await new Promise((resolve) => setTimeout(resolve, 50))
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    }
  })
})
