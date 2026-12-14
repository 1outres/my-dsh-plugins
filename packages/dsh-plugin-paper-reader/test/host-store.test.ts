import { readdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { assertSafeId, exportBaseName, slugPart } from "../src/host/paths"
import { FakeClock, makeRecord, openStore, tempDir } from "./host-support"

describe("JsonPaperStore", () => {
  let dir: Awaited<ReturnType<typeof tempDir>>
  beforeEach(async () => {
    dir = await tempDir()
  })
  afterEach(async () => {
    await dir.cleanup()
  })

  it("writes atomically, reloads, and leaves no temporary files", async () => {
    const clock = new FakeClock()
    const store = await openStore(dir.path, clock)
    const record = makeRecord()
    await store.create(record)
    clock.advance(5)
    await store.update(record.summary.id, (current) => ({
      ...current,
      summary: { ...current.summary, title: "New" },
    }))
    const reloaded = await openStore(dir.path, clock)
    expect(reloaded.get(record.summary.id)?.summary.title).toBe("New")
    expect(reloaded.get(record.summary.id)?.revision).toBe(1)
    const index = JSON.parse(await readFile(join(dir.path, ".paper-reader", "index.json"), "utf8"))
    expect(index.version).toBe(1)
    expect(index.papers[0].id).toBe(record.summary.id)
    const files = await readdir(join(dir.path, ".paper-reader", "papers"))
    expect(files).toEqual([`${record.summary.id}.json`])
  })

  it("increments revisions, emits frames after commit, and returns detached copies", async () => {
    const clock = new FakeClock()
    const store = await openStore(dir.path, clock)
    const record = makeRecord()
    await store.create(record)
    const frames: { kind: string; revision?: number }[] = []
    store.watchPaper(record.summary.id, (frame) =>
      frames.push({
        kind: frame.kind,
        ...("revision" in frame ? { revision: frame.revision } : {}),
      }),
    )
    let library = 0
    store.watchLibrary(() => library++)
    await store.update(record.summary.id, (current) => ({
      ...current,
      memo: { ...current.memo, q1: { text: "x", referenceIds: [] }, revision: 1 },
    }))
    expect(frames).toContainEqual({ kind: "memo", revision: 1 })
    expect(library).toBe(1)
    const copy = store.get(record.summary.id)
    ;(copy as { summary: { title: string } }).summary.title = "mutated"
    expect(store.get(record.summary.id)?.summary.title).not.toBe("mutated")
  })

  it("deduplicates sources by path and canonical or resolved URL", async () => {
    const store = await openStore(dir.path, new FakeClock())
    await store.create(makeRecord({ id: "a", url: "https://arxiv.org/abs/1706.03762" }))
    await store.create(makeRecord({ id: "b", path: "/papers/x.pdf" }))
    expect(
      store.findBySource({ kind: "url", url: "https://arxiv.org/abs/1706.03762" })?.summary.id,
    ).toBe("a")
    expect(store.findBySource({ kind: "path", path: "/papers/x.pdf" })?.summary.id).toBe("b")
    expect(store.findBySource({ kind: "path", path: "/papers/y.pdf" })).toBeUndefined()
  })

  it("rejects invalid records and refuses a corrupt index", async () => {
    const store = await openStore(dir.path, new FakeClock())
    const bad = { ...makeRecord(), sections: [{ id: "x", bucket: "nonsense" }] }
    await expect(store.create(bad as never)).rejects.toThrow()
    await writeFile(join(dir.path, ".paper-reader", "index.json"), "{not json")
    await expect(openStore(dir.path, new FakeClock())).rejects.toThrow()
  })

  it("skips a corrupt unindexed record with a diagnostic instead of deleting it", async () => {
    const store = await openStore(dir.path, new FakeClock())
    await store.create(makeRecord({ id: "good" }))
    const corrupt = join(dir.path, ".paper-reader", "papers", "broken.json")
    await writeFile(corrupt, "{}")
    const reloaded = await openStore(dir.path, new FakeClock())
    expect(reloaded.list().map((record) => record.summary.id)).toEqual(["good"])
    expect(await readFile(corrupt, "utf8")).toBe("{}")
  })

  it("chooses safe export names and adds the id prefix on collision", async () => {
    const store = await openStore(dir.path, new FakeClock())
    const first = makeRecord({ id: "aaaaaaaa-1111", title: "Sentence Aligned Reading!" })
    const second = makeRecord({ id: "bbbbbbbb-2222", title: "Sentence Aligned Reading!" })
    await store.create(first)
    await store.create(second)
    const firstPath = await store.nextExportPath(first)
    expect(firstPath).toBe(join(dir.path, "2024_ochiai_sentence-aligned-reading.md"))
    await writeFile(firstPath, "x")
    await store.update(first.summary.id, (record) => ({
      ...record,
      summary: { ...record.summary, markdownPath: firstPath },
    }))
    const updated = store.get(first.summary.id)
    if (updated === undefined) throw new Error("missing record")
    expect(await store.nextExportPath(updated)).toBe(firstPath)
    expect(await store.nextExportPath(second)).toBe(
      join(dir.path, "2024_ochiai_sentence-aligned-reading-bbbbbbbb.md"),
    )
  })
})

describe("paths", () => {
  it("rejects ids that could escape the store directory", () => {
    for (const id of ["", ".", "..", "../x", "a/b", "a\\b"])
      expect(() => assertSafeId(id)).toThrow()
    expect(assertSafeId("123e4567-e89b")).toBe("123e4567-e89b")
  })

  it("builds ASCII slugs with fallbacks", () => {
    expect(slugPart("Émile Zoë", "x")).toBe("emile-zoe")
    expect(slugPart("論文", "untitled")).toBe("untitled")
    expect(exportBaseName("abcdefgh-1", "論文", [], null, false)).toBe(
      "undated_unknown_untitled.md",
    )
    expect(exportBaseName("abcdefgh-1", "A".repeat(100), ["Smith, J."], 2020, true)).toBe(
      `2020_smith_${"a".repeat(60)}-abcdefgh.md`,
    )
  })
})
