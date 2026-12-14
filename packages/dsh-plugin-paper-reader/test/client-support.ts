import { vi } from "vitest"
import type { PaperReaderBridge } from "../src/client/bridge"
import { en } from "../src/client/i18n"
import type { ClientOutcome, RemoteFailure } from "../src/client/types"
import type {
  PaperDetail,
  PaperMemo,
  PaperReference,
  PaperSection,
  PaperSectionToc,
  PaperSummary,
  PaperTimer,
  PaperWatchFrame,
  TranslationProgress,
} from "../src/shared/model"

export const translate = (key: string, params: Record<string, unknown> = {}): string => {
  const template = (en as Record<string, string>)[key]
  if (template === undefined) throw new Error(`missing i18n key ${key}`)
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? `{${name}}`))
}

export const PAPER_ID = "a1b2c3d4-paper"
export const NOW = 1_800_000_000_000

export const SUMMARY: PaperSummary = {
  id: PAPER_ID,
  title: "Sentence Aligned Reading",
  authors: ["Yoichi Ochiai", "Ada Lovelace"],
  year: 2024,
  doi: "10.1000/example",
  arxivId: "2401.00001",
  source: {
    kind: "url",
    url: "https://arxiv.org/abs/2401.00001",
    resolvedUrl: "https://arxiv.org/html/2401.00001",
  },
  markdownPath: null,
  createdAt: NOW - 10_000,
  updatedAt: NOW - 5_000,
}

export function emptyMemo(revision = 0): PaperMemo {
  const answer = { text: "", referenceIds: [] }
  return {
    q1: answer,
    q2: answer,
    q3: answer,
    q4: answer,
    q5: answer,
    q6: answer,
    revision,
    updatedAt: NOW,
  }
}

export const TIMER: PaperTimer = {
  status: "idle",
  durationMs: 60 * 60_000,
  remainingMs: 60 * 60_000,
  endsAt: null,
  updatedAt: NOW,
  expiredAt: null,
  memoPromptSeq: 0,
}

export const TRANSLATION: TranslationProgress = {
  status: "running",
  total: 5,
  completed: 3,
  attempt: 1,
  provider: "deepseek",
  model: "deepseek-chat",
  error: null,
  updatedAt: NOW,
  nextRetryAt: null,
}

export const REFERENCES: readonly PaperReference[] = [
  {
    id: "r000001",
    label: "[1]",
    text: "A. Author. Prior work on reading. 2020.",
    doi: null,
    url: null,
  },
  {
    id: "r000002",
    label: "[2]",
    text: "B. Writer. Another study. 2021.",
    doi: null,
    url: "https://example.org/b",
  },
]

function toc(section: PaperSection): PaperSectionToc {
  const sentences = section.blocks.filter((block) => block.kind === "sentence")
  return {
    id: section.id,
    bucket: section.bucket,
    originalHeading: section.originalHeading,
    sourceOrder: section.sourceOrder,
    sentenceCount: sentences.length,
    translatedCount: sentences.filter((block) => block.ja !== null).length,
  }
}

export const SECTIONS: readonly PaperSection[] = [
  {
    id: "sec-intro",
    bucket: "introduction",
    originalHeading: "1. Introduction",
    sourceOrder: 1,
    blocks: [
      {
        kind: "sentence",
        id: "s000002",
        role: "body",
        en: "We read papers.",
        ja: "我々は論文を読む。",
      },
    ],
    referenceIds: [],
  },
  {
    id: "sec-study",
    bucket: "results",
    originalHeading: "5. User Study",
    sourceOrder: 4,
    blocks: [
      {
        kind: "sentence",
        id: "s000010",
        role: "body",
        en: "Participants read faster.",
        ja: "参加者はより速く読んだ。",
      },
      { kind: "equation", id: "e1", text: "t = \\frac{w}{r}", format: "latex" },
      { kind: "code", id: "c1", text: "print('hi')", language: "python" },
      { kind: "sentence", id: "s000011", role: "caption", en: "Figure 2: Reading time.", ja: null },
    ],
    referenceIds: [],
  },
  {
    id: "sec-abstract",
    bucket: "abstract",
    originalHeading: "Abstract",
    sourceOrder: 0,
    blocks: [
      {
        kind: "sentence",
        id: "s000001",
        role: "body",
        en: "This is a study.",
        ja: "これは研究である。",
      },
    ],
    referenceIds: [],
  },
  {
    id: "sec-pilot",
    bucket: "results",
    originalHeading: "4. Pilot",
    sourceOrder: 3,
    blocks: [],
    referenceIds: [],
  },
  {
    id: "sec-refs",
    bucket: "references",
    originalHeading: "References",
    sourceOrder: 6,
    blocks: [],
    referenceIds: ["r000001", "r000002"],
  },
  {
    id: "sec-conclusion",
    bucket: "conclusion",
    originalHeading: "6. Conclusion",
    sourceOrder: 5,
    blocks: [{ kind: "sentence", id: "s000020", role: "body", en: "It works.", ja: null }],
    referenceIds: [],
  },
]

export function sectionById(id: string): PaperSection {
  const section = SECTIONS.find((candidate) => candidate.id === id)
  if (section === undefined) throw new Error(id)
  return section
}

export function detail(overrides: Partial<PaperDetail> = {}): PaperDetail {
  return {
    revision: 3,
    serverNow: NOW,
    summary: SUMMARY,
    sections: SECTIONS.map(toc),
    references: REFERENCES,
    translation: TRANSLATION,
    memo: emptyMemo(1),
    timer: TIMER,
    ...overrides,
  }
}

export function ok<T>(value: T): ClientOutcome<T> {
  return { status: "ok", value }
}

export function fail(code: string, message = code, extra: object = {}): ClientOutcome<never> {
  return { status: "error", error: { code, message, ...extra } as RemoteFailure }
}

export interface FakeWatch<T> {
  readonly paperId?: string
  readonly emit: (value: T) => void
  readonly error: (error: RemoteFailure) => void
  stopped: boolean
}

export interface FakeBridge extends PaperReaderBridge {
  readonly paperWatches: FakeWatch<PaperWatchFrame>[]
  readonly libraryWatches: FakeWatch<import("../src/shared/model").LibrarySnapshot>[]
  readonly audioWatches: FakeWatch<import("../src/shared/audio").AudioDetail>[]
}

export function fakeBridge(overrides: Partial<PaperReaderBridge> = {}): FakeBridge {
  const paperWatches: FakeWatch<PaperWatchFrame>[] = []
  const libraryWatches: FakeBridge["libraryWatches"] = []
  const audioWatches: FakeBridge["audioWatches"] = []
  const unused = vi.fn(async () => fail("unused"))
  const bridge: FakeBridge = {
    paperWatches,
    libraryWatches,
    audioWatches,
    library: unused,
    paper: vi.fn(async () => ok(detail())),
    section: vi.fn(async (_paperId: string, sectionId: string) => ok(sectionById(sectionId))),
    open: unused,
    uploadPdf: unused,
    search: unused,
    retryTranslation: unused,
    saveMemo: vi.fn(async (_paperId: string, baseRevision: number, memo: PaperMemo) =>
      ok({ ...memo, revision: baseRevision + 1 }),
    ),
    updateTimer: unused,
    exportMarkdown: unused,
    audio: unused,
    generateAudio: unused,
    cancelAudio: unused,
    audioClip: unused,
    exportMp3: unused,
    ttsHealth: unused,
    consultTarget: unused,
    setConsultSession: unused,
    figureImage: unused,
    reextract: unused,
    watchAudio(paperId, onDetail, onError) {
      const watch = { paperId, emit: onDetail, error: onError, stopped: false }
      audioWatches.push(watch)
      return () => {
        watch.stopped = true
      }
    },
    watchLibrary(onSnapshot, onError) {
      const watch = { emit: onSnapshot, error: onError, stopped: false }
      libraryWatches.push(watch)
      return () => {
        watch.stopped = true
      }
    },
    watchPaper(paperId, onFrame, onError) {
      const watch = { paperId, emit: onFrame, error: onError, stopped: false }
      paperWatches.push(watch)
      return () => {
        watch.stopped = true
      }
    },
    dispose: vi.fn(),
    ...overrides,
  }
  return bridge
}

export function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  }
}

export async function flush(): Promise<void> {
  for (let index = 0; index < 5; index += 1) await Promise.resolve()
}
