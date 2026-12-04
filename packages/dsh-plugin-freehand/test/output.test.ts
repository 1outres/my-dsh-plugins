import { describe, expect, it } from "vitest"
import { type OutputFiles, readCommandOutput } from "../src/agent/output"

function filesOf(contents: Record<string, string> = {}) {
  const store = new Map(Object.entries(contents))
  const written: string[] = []
  const files: OutputFiles = {
    write: async (path, text) => {
      written.push(path)
      store.set(path, text)
    },
    copy: async (from, to) => {
      written.push(to)
      store.set(to, store.get(from) ?? "")
    },
    size: async (path) => Buffer.byteLength(store.get(path) ?? ""),
    readRange: async (path, start, length) =>
      Buffer.from(store.get(path) ?? "")
        .subarray(start, start + length)
        .toString("utf8"),
  }
  return { files, store, written }
}

const limits = { maxChars: 6, readMaxBytes: 8 }

describe("command output", () => {
  it("keeps short output in memory and saves nothing", async () => {
    const { files, written } = filesOf()
    const output = await readCommandOutput(
      files,
      { text: "abc", truncated: false },
      "/s/output/c1.txt",
      limits,
    )
    expect(output).toEqual({ output: "abc", fullOutputPath: null })
    expect(written).toEqual([])
  })

  it("saves output longer than the limit and names the file", async () => {
    const { files, store } = filesOf()
    const output = await readCommandOutput(
      files,
      { text: "abcdefghij", truncated: false },
      "/s/output/c1.txt",
      limits,
    )
    expect(output).toEqual({ output: "abcdefghij", fullOutputPath: "/s/output/c1.txt" })
    expect(store.get("/s/output/c1.txt")).toBe("abcdefghij")
  })

  it("copies the shell's full copy and reads its head and tail when the shell cut the output", async () => {
    const { files, store } = filesOf({ "/tmp/spill": "0123456789abcdefghij" })
    const output = await readCommandOutput(
      files,
      { text: "cdefghij", truncated: true, spillPath: "/tmp/spill" },
      "/s/output/c1.txt",
      limits,
    )
    expect(store.get("/s/output/c1.txt")).toBe("0123456789abcdefghij")
    expect(output).toEqual({
      output: "0123\n…[12 bytes omitted here; full output: /s/output/c1.txt]…\nghij",
      fullOutputPath: "/s/output/c1.txt",
    })
  })

  it("fails when the shell cut the output and kept no full copy", async () => {
    const { files } = filesOf()
    await expect(
      readCommandOutput(files, { text: "x", truncated: true }, "/s/output/c1.txt", limits),
    ).rejects.toThrow("no full copy")
  })
})
