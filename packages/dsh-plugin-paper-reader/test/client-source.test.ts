import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { PR_CSS } from "../src/client/styles"

const clientDirectory = fileURLToPath(new URL("../src/client", import.meta.url))

const NON_COLOR_TOKENS = new Set([
  "--dsw-radius-sm",
  "--dsw-radius-md",
  "--dsw-focus-ring-color",
  "--dsw-elevation-prominent",
])

function sources(directory: string): { path: string; text: string }[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return sources(path)
    return [{ path: relative(clientDirectory, path), text: readFileSync(path, "utf8") }]
  })
}

describe("client stylesheet", () => {
  it("uses only --dsw-alias-* colour tokens plus host radius/focus/elevation", () => {
    const tokens = [...PR_CSS.matchAll(/--dsw-[a-z0-9-]+/g)].map((match) => match[0])
    expect(tokens.length).toBeGreaterThan(20)
    expect(
      tokens.filter((token) => !token.startsWith("--dsw-alias-") && !NON_COLOR_TOKENS.has(token)),
    ).toEqual([])
  })

  it("has no literal colours", () => {
    expect(PR_CSS).not.toMatch(
      /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|(?<![-\w])(white|black)(?![-\w])/,
    )
  })

  it("names only pr- classes", () => {
    const classes = [...PR_CSS.matchAll(/\.(-?[a-z][a-z0-9-]*)/g)].map((match) => match[1])
    expect(classes.filter((name) => !name?.startsWith("pr-"))).toEqual([])
  })

  it("is responsive and respects reduced motion", () => {
    expect(PR_CSS).toContain("@media (max-width:")
    expect(PR_CSS).toContain("prefers-reduced-motion")
  })
})

describe("client sources", () => {
  const all = sources(clientDirectory)

  it("import no Harness Client runtime package and nothing from the Host half", () => {
    expect(
      all.filter(({ text }) => /from "@deepseek-ai\//.test(text)).map(({ path }) => path),
    ).toEqual([])
    expect(
      all.filter(({ text }) => /from "\.\.?\/(\.\.\/)*host\//.test(text)).map(({ path }) => path),
    ).toEqual([])
  })

  it("make no native, filesystem, or external navigation calls", () => {
    const forbidden =
      /\b(require\(|process\.|window\.open|location\.(href|assign)|fetch\(|XMLHttpRequest|eval\(|innerHTML|dangerouslySetInnerHTML)/
    expect(all.filter(({ text }) => forbidden.test(text)).map(({ path }) => path)).toEqual([])
  })

  it("never writes memo answers or translations outside the user-edit paths", () => {
    const writers = all.filter(({ text }) => /saveMemo\(/.test(text)).map(({ path }) => path)
    expect(writers.sort()).toEqual(["bridge.ts", "state/memo.ts", "types.ts"])
  })

  it("class names used by components exist in the stylesheet", () => {
    const used = new Set<string>()
    for (const { path, text } of all) {
      if (!path.endsWith(".tsx")) continue
      for (const match of text.matchAll(/className=(?:"([^"]+)"|\{`([^`]+)`\})/g)) {
        for (const name of (match[1] ?? match[2] ?? "").split(/\s+/)) {
          if (name.startsWith("pr-") && !name.includes("$")) used.add(name)
        }
      }
    }
    const defined = new Set([...PR_CSS.matchAll(/\.(pr-[a-z0-9-]+)/g)].map((match) => match[1]))
    expect([...used].filter((name) => !defined.has(name)).sort()).toEqual([])
  })
})
