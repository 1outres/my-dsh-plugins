import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { PAPER_READER_CONTRIBUTION } from "../src/client/contribution"
import { en, ja } from "../src/client/i18n"
import { MEMO_QUESTION_IDS, MEMO_QUESTIONS_JA, SECTION_BUCKETS } from "../src/shared/model"
import {
  PAPER_READER_PACKAGE,
  PAPER_READER_REMOTE_METHODS,
  PAPER_READER_SERVICE,
} from "../src/shared/remote"

const clientDirectory = fileURLToPath(new URL("../src/client", import.meta.url))

function sourceTexts(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? sourceTexts(path) : [readFileSync(path, "utf8")]
  })
}

const EXPECTED_PARAMETERS: Record<string, readonly string[]> = {
  library: [],
  paper: ["paperId"],
  section: ["paperId", "sectionId"],
  watchLibrary: [],
  watchPaper: ["paperId"],
  open: ["input"],
  uploadPdf: ["input"],
  search: ["query", "limit"],
  retryTranslation: ["paperId"],
  saveMemo: ["paperId", "baseRevision", "memo"],
  updateTimer: ["paperId", "action"],
  exportMarkdown: ["paperId"],
  audio: ["paperId"],
  watchAudio: ["paperId"],
  generateAudio: ["paperId"],
  cancelAudio: ["paperId"],
  audioClip: ["paperId", "sentenceId", "lang"],
  exportMp3: ["paperId", "order"],
  ttsHealth: [],
  consultTarget: ["paperId"],
  setConsultSession: ["paperId", "sessionId"],
  figureImage: ["paperId", "figureId"],
  reextract: ["paperId"],
}

describe("Remote contribution", () => {
  it("declares exactly the frozen method list", () => {
    expect(PAPER_READER_CONTRIBUTION.package).toBe(PAPER_READER_PACKAGE)
    expect(PAPER_READER_CONTRIBUTION.descriptors.map((descriptor) => descriptor.method)).toEqual([
      ...PAPER_READER_REMOTE_METHODS,
    ])
  })

  it("names parameters exactly as the Host signature with strict JSON codecs", () => {
    for (const descriptor of PAPER_READER_CONTRIBUTION.descriptors) {
      expect(descriptor.service).toBe(PAPER_READER_SERVICE)
      expect(descriptor.namespace).toBe(PAPER_READER_SERVICE)
      expect(descriptor.id).toBe(`${PAPER_READER_PACKAGE}#${descriptor.method}`)
      expect(descriptor.invocation).toEqual({ kind: "direct" })
      expect(descriptor.result.mode).toBe("strict")
      expect(descriptor.parameters.map((parameter) => parameter.name)).toEqual(
        EXPECTED_PARAMETERS[descriptor.method],
      )
      for (const parameter of descriptor.parameters) {
        expect(parameter.wire).toBe(parameter.name)
        expect(parameter.source).toBe("json")
        expect(parameter.codec.mode).toBe("strict")
      }
    }
  })

  it("streams only the watch methods with signal cancellation", () => {
    const streaming = PAPER_READER_CONTRIBUTION.descriptors.filter(
      (descriptor) => (descriptor as { mode?: string }).mode === "stream",
    )
    expect(streaming.map((descriptor) => descriptor.method)).toEqual([
      "watchLibrary",
      "watchPaper",
      "watchAudio",
    ])
    for (const descriptor of streaming) {
      expect((descriptor as { cancellation?: unknown }).cancellation).toEqual({
        parameter: "signal",
      })
      expect(descriptor.parameters.some((parameter) => parameter.name === "signal")).toBe(false)
    }
  })
})

describe("client dictionaries", () => {
  it("have identical en and ja key sets with nonblank values", () => {
    expect(Object.keys(ja).sort()).toEqual(Object.keys(en).sort())
    for (const value of [...Object.values(en), ...Object.values(ja)]) {
      expect(value.trim().length).toBeGreaterThan(0)
    }
  })

  it("keep the same interpolation placeholders in both languages", () => {
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      const placeholders = (text: string) =>
        [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
      expect(placeholders(ja[key]), key).toEqual(placeholders(en[key]))
    }
  })

  it("uses the six agreed Japanese questions verbatim", () => {
    for (const id of MEMO_QUESTION_IDS) {
      expect(ja[`memo.${id}`]).toBe(MEMO_QUESTIONS_JA[id])
    }
  })

  it("labels every section bucket and the three view modes", () => {
    for (const bucket of SECTION_BUCKETS) {
      expect(en).toHaveProperty(`section.${bucket}`)
    }
    expect(ja.bilingual).toBe("対訳")
    expect(ja.englishOnly).toBe("English")
    expect(ja.japaneseOnly).toBe("日本語のみ")
    expect(ja.sectionTitle).toBe("{bucket}（原文: {heading}）")
  })

  it("defines every literal key the client sources translate", () => {
    const keys = new Set<string>()
    for (const text of sourceTexts(clientDirectory)) {
      for (const match of text.matchAll(/\bt\(\s*"([^"]+)"/g)) keys.add(match[1] as string)
    }
    expect(keys.size).toBeGreaterThan(30)
    expect([...keys].filter((key) => !(key in en))).toEqual([])
  })
})
