import { describe, expect, it } from "vitest"
import {
  reconcileTranscript,
  type TranscriptPorts,
  writeTranscript,
} from "../src/agent/transcript-sync"
import { renderTranscript } from "../src/core/transcript"
import type { ResolvedEdit, SurfaceNode } from "../src/core/types"
import { assistant, call, image, system, text, tool, user } from "./nodes"

const PATH = "/h/freehand/s1/transcript.json"

const nodes: SurfaceNode[] = [
  system(0, "prompt"),
  user(1, text("task")),
  assistant(2, call("c1", "cat big")),
  tool(3, "c1", "very long output"),
  assistant(4, call("c2", "edit transcript")),
]

function setup(options: { refuseApply?: boolean } = {}) {
  const files = new Map<string, string>()
  const applied: ResolvedEdit[] = []
  const imported: string[] = []
  const ports: TranscriptPorts = {
    read: async (path) => files.get(path) ?? null,
    write: async (path, text) => {
      files.set(path, text)
    },
    importImage: async (path) => {
      imported.push(path)
      return path.endsWith(".png")
        ? { ok: true, image: image("sha256:new") }
        : { ok: false, reason: `image ${path} is not a PNG, JPEG, GIF or WebP file` }
    },
    nodes: () => nodes,
    apply: (edit) => {
      if (options.refuseApply === true) throw new Error("surface replace at seq 9: bad range")
      applied.push(edit)
    },
  }
  return { ports, files, applied, imported }
}

function edited(items: unknown[]): string {
  return JSON.stringify({ items })
}

const keptTail = [
  {
    id: "2",
    role: "assistant",
    content: [{ type: "tool-call", id: "c1", name: "bash", arguments: '{"command":"cat big"}' }],
  },
  { id: "3", role: "tool", toolCallId: "c1", content: [{ type: "text", text: "short" }] },
  {
    id: "4",
    role: "assistant",
    content: [
      { type: "tool-call", id: "c2", name: "bash", arguments: '{"command":"edit transcript"}' },
    ],
  },
]

describe("transcript sync", () => {
  it("writes the current surface before a command", async () => {
    const { ports, files } = setup()
    const written = await writeTranscript(ports, PATH)
    expect(written).toBe(renderTranscript(nodes))
    expect(files.get(PATH)).toBe(written)
  })

  it("does nothing when the file did not change or is gone", async () => {
    const { ports, files, applied } = setup()
    const written = await writeTranscript(ports, PATH)
    expect(await reconcileTranscript(ports, PATH, written)).toBeNull()
    files.delete(PATH)
    expect(await reconcileTranscript(ports, PATH, written)).toBeNull()
    expect(applied).toEqual([])
  })

  it("applies a valid edit and says so", async () => {
    const { ports, files, applied } = setup()
    const written = await writeTranscript(ports, PATH)
    files.set(
      PATH,
      edited([{ id: "1", role: "user", content: [{ type: "text", text: "task" }] }, ...keptTail]),
    )
    expect(await reconcileTranscript(ports, PATH, written)).toBe(
      "[harness] loaded your edited transcript.json (4 -> 4 items).",
    )
    expect(applied).toEqual([
      {
        operations: [
          { kind: "replace-tool-result", seq: 3, content: [{ type: "text", text: "short" }] },
        ],
        counts: { before: 4, after: 4 },
      },
    ])
  })

  it("imports new images before it applies anything", async () => {
    const { ports, files, applied, imported } = setup()
    const written = await writeTranscript(ports, PATH)
    files.set(
      PATH,
      edited([
        { id: "1", role: "user", content: [{ type: "text", text: "task" }] },
        ...keptTail,
        { role: "user", content: [{ type: "image", path: "/w/shot.png" }] },
      ]),
    )
    await reconcileTranscript(ports, PATH, written)
    expect(imported).toEqual(["/w/shot.png"])
    expect(applied[0]?.operations.at(-1)).toEqual({
      kind: "append-user",
      content: [image("sha256:new")],
    })
  })

  it("rejects text that is not a transcript and writes the real one back", async () => {
    const { ports, files, applied } = setup()
    const written = await writeTranscript(ports, PATH)
    files.set(PATH, "{ not json")
    const note = await reconcileTranscript(ports, PATH, written)
    expect(note).toMatch(
      /^\[harness\] transcript\.json was edited but could not be loaded \(not valid JSON/,
    )
    expect(files.get(PATH)).toBe(renderTranscript(nodes))
    expect(applied).toEqual([])
  })

  it("rejects an edit that breaks a rule", async () => {
    const { ports, files, applied } = setup()
    const written = await writeTranscript(ports, PATH)
    files.set(PATH, edited(keptTail.slice(0, 2)))
    expect(await reconcileTranscript(ports, PATH, written)).toBe(
      "[harness] transcript.json was edited but could not be loaded (the removed item 1 needs a kept user item next to it or one new user item in its place); the previous transcript is used.",
    )
    expect(files.get(PATH)).toBe(renderTranscript(nodes))
    expect(applied).toEqual([])
  })

  it("rejects an edit with an image that cannot be imported", async () => {
    const { ports, files, applied } = setup()
    const written = await writeTranscript(ports, PATH)
    files.set(
      PATH,
      edited([
        { id: "1", role: "user", content: [{ type: "text", text: "task" }] },
        ...keptTail,
        { role: "user", content: [{ type: "image", path: "/w/a.txt" }] },
      ]),
    )
    expect(await reconcileTranscript(ports, PATH, written)).toBe(
      "[harness] transcript.json was edited but could not be loaded (image /w/a.txt is not a PNG, JPEG, GIF or WebP file); the previous transcript is used.",
    )
    expect(applied).toEqual([])
    expect(files.get(PATH)).toBe(renderTranscript(nodes))
  })

  it("reports an edit the session refuses", async () => {
    const { ports, files } = setup({ refuseApply: true })
    const written = await writeTranscript(ports, PATH)
    files.set(
      PATH,
      edited([{ id: "1", role: "user", content: [{ type: "text", text: "task" }] }, ...keptTail]),
    )
    expect(await reconcileTranscript(ports, PATH, written)).toBe(
      "[harness] transcript.json was edited but could not be loaded (the session refused the edit: surface replace at seq 9: bad range); the previous transcript is used.",
    )
    expect(files.get(PATH)).toBe(renderTranscript(nodes))
  })
})
