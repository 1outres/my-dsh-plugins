import { describe, expect, it } from "vitest"
import { sessionPaths } from "../src/core/files"

describe("session files", () => {
  it("keeps every file of a session in its own directory", () => {
    const paths = sessionPaths("/home/u/.dsh/freehand", "s-1")
    expect(paths.directory).toBe("/home/u/.dsh/freehand/s-1")
    expect(paths.transcript).toBe("/home/u/.dsh/freehand/s-1/transcript.json")
    expect(paths.output("call_7")).toBe("/home/u/.dsh/freehand/s-1/output/call_7.txt")
  })

  it("keeps a tool call id from leaving the output directory", () => {
    const paths = sessionPaths("/h", "s")
    expect(paths.output("../x/y:z")).toBe("/h/s/output/___x_y_z.txt")
  })

  it("refuses a session id that is not a plain name", () => {
    expect(() => sessionPaths("/h", "../s")).toThrow("session id")
    expect(() => sessionPaths("/h", "")).toThrow("session id")
  })
})
