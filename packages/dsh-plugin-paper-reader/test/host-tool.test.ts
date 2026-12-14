import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createPaperReaderTool, runPaperReaderTool } from "../src/host/tool"
import { PAPER_READER_OPEN_SCHEME } from "../src/shared/remote"
import { createHarness, tempDir } from "./host-support"

describe("paper_reader tool", () => {
  let dir: Awaited<ReturnType<typeof tempDir>>
  beforeEach(async () => {
    dir = await tempDir()
  })
  afterEach(async () => {
    await dir.cleanup()
  })

  it("declares the frozen schema", async () => {
    const { service } = await createHarness(dir.path)
    const tool = createPaperReaderTool(service)
    expect(tool.name).toBe("paper_reader")
    expect(tool.parameters).toMatchObject({
      type: "object",
      required: ["action"],
      properties: {
        action: {
          type: "string",
          enum: ["open", "search", "list", "status", "export", "read_section"],
        },
        path: { type: "string" },
        url: { type: "string" },
        query: { type: "string" },
        limit: { type: "integer" },
        paperId: { type: "string" },
        section: { type: "string" },
      },
    })
    expect(tool.description).toContain("Do not put paper body text")
  })

  it.each([
    [{ action: "open" }, /exactly one of path or url/u],
    [{ action: "open", path: "/a.pdf", url: "https://x.org" }, /exactly one/u],
    [{ action: "open", path: "relative.pdf" }, /absolute/u],
    [{ action: "open", path: "/a/file.txt" }, /\.pdf/u],
    [{ action: "open", url: "ftp://x.org/p" }, /HTTP/u],
    [{ action: "search", query: "  " }, /query/u],
    [{ action: "search", query: "x", limit: 9 }, /limit/u],
    [{ action: "status" }, /paperId/u],
    [{ action: "export", paperId: "" }, /paperId/u],
  ] as const)("rejects %j", async (args, message) => {
    const { service } = await createHarness(dir.path)
    await expect(runPaperReaderTool(service, args)).rejects.toThrow(message)
  })

  it("open returns metadata and the exact opener URI, never body text", async () => {
    const harness = await createHarness(dir.path)
    const result = await runPaperReaderTool(harness.service, {
      action: "open",
      url: "https://example.org/p",
    })
    const id = harness.store.list()[0]?.summary.id ?? ""
    const uri = `${PAPER_READER_OPEN_SCHEME}${encodeURIComponent(id)}`
    expect(result.openUri).toBe(uri)
    expect(result.text).toBe(
      [
        'Opened "Sample Paper" in Paper reader.',
        `Paper id: ${id}`,
        `Translation: 0/4 sentences; extraction is complete and remaining batches continue in the background.`,
        `Open: ${uri}`,
        "Use the Open paper link in this tool result. Do not summarize or paraphrase the paper in chat.",
      ].join("\n"),
    )
    expect(result.text).not.toContain("complete sentence of body text")
    await harness.translation.whenIdle()

    const memo = harness.service.detail(id).memo
    await harness.service.saveMemo(id, memo.revision, {
      ...memo,
      q1: { text: "SECRET MEMO", referenceIds: [] },
    })
    const status = await runPaperReaderTool(harness.service, { action: "status", paperId: id })
    expect(status.text).toContain("Translation state: complete")
    expect(status.text).toContain("Translated: 4/4 sentences")
    expect(status.text).toContain("Model: deepseek/deepseek-chat")
    expect(status.text).not.toContain("SECRET MEMO")
    expect(status.text).not.toContain("訳")
    const list = await runPaperReaderTool(harness.service, { action: "list" })
    expect(list.text).toContain(`Paper id: ${id}`)
    expect(list.text).not.toContain("SECRET MEMO")
    const exported = await runPaperReaderTool(harness.service, { action: "export", paperId: id })
    expect(exported.text).toMatch(/^Saved "Sample Paper" to \/.+\.md\.$/u)
    expect(exported.openUri).toBeUndefined()
  })

  it("search lists exact candidates and asks the user to choose", async () => {
    const harness = await createHarness(dir.path, {
      search: {
        search: async () => [
          {
            title: "Exact Title",
            authors: ["A B"],
            year: null,
            doi: null,
            arxivId: null,
            url: "https://x.org/1",
            venue: null,
          },
        ],
      },
    })
    const result = await runPaperReaderTool(harness.service, { action: "search", query: "reading" })
    expect(result.text).toBe(
      [
        "Found 1 paper candidates. Ask the user to choose; do not choose for them.",
        "",
        "1. Exact Title (undated) — A B",
        "   Venue: unavailable",
        "   DOI: none",
        "   URL: https://x.org/1",
        'Open the user\'s choice with paper_reader action="open" and its URL.',
      ].join("\n"),
    )
    const empty = await runPaperReaderTool((await createHarness(dir.path)).service, {
      action: "search",
      query: "zzz",
    })
    expect(empty.text).toMatch(/no paper candidates/iu)
  })

  it("passes paywall guidance through as the tool error", async () => {
    const { PaperReaderOperationError } = await import("../src/host/errors")
    const harness = await createHarness(dir.path, {
      fetched: async () => {
        throw new PaperReaderOperationError(
          "paywalled",
          "Full text is not accessible at this URL. Ask the user to provide a local PDF; do not infer the paper from its abstract.",
        )
      },
    })
    await expect(
      runPaperReaderTool(harness.service, { action: "open", url: "https://pub.example/x" }),
    ).rejects.toThrow("Ask the user to provide a local PDF")
  })

  it("renders only a text block", async () => {
    const { service } = await createHarness(dir.path)
    const tool = createPaperReaderTool(service)
    expect(tool.output?.render({}, { text: "hello", openUri: "paper-reader://open/x" })).toEqual([
      { type: "text", text: "hello" },
    ])
  })
})

describe("read_section and consultation sessions", () => {
  it("returns a section verbatim and records the calling Session", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises")
    const { tmpdir } = await import("node:os")
    const { join } = await import("node:path")
    const root = await mkdtemp(join(tmpdir(), "pr-tool-"))
    try {
      const { createHarness } = await import("./host-support")
      const harness = await createHarness(root)
      const { service } = harness
      const opened = await service.open({ kind: "url", url: "https://example.org/paper" })
      const paperId = opened.record.summary.id
      const remembered: [string, string, boolean][] = []
      const tool = createPaperReaderTool(service, {
        remember: async (id, sessionId, replace) => {
          remembered.push([id, sessionId, replace])
        },
      })
      const section = opened.record.sections[0]
      const result = (await tool.execute(
        { action: "read_section", paperId, section: section?.id ?? "" },
        { agent: { id: "session-1" } } as never,
      )) as { text: string }
      expect(result.text).toContain(`Paper: ${opened.record.summary.title}`)
      expect(result.text).toContain("EN: ")
      expect(remembered).toEqual([[paperId, "session-1", false]])
      await expect(
        tool.execute(
          { action: "read_section", paperId, section: "nothing-like-this" },
          {} as never,
        ),
      ).rejects.toThrow(/No section matches/u)
      harness.translation.dispose()
      harness.timers.dispose()
      harness.audio.dispose()
      await new Promise((resolve) => setTimeout(resolve, 50))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
