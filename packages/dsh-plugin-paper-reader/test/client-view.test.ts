import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { createPaperReaderController } from "../src/client/controller"
import { ja } from "../src/client/i18n"
import { LibraryView } from "../src/client/LibraryView"
import { PaperReaderPage } from "../src/client/PaperReaderPage"
import {
  orderedSections,
  ReaderView,
  sectionCounts,
  TranslationStatus,
} from "../src/client/ReaderView"
import { SectionView } from "../src/client/SectionView"
import type { SentenceViewMode } from "../src/client/state/preferences"
import { createSectionStore } from "../src/client/state/section"
import { ViewToggle } from "../src/client/ViewToggle"
import {
  detail,
  fakeBridge,
  flush,
  memoryStorage,
  PAPER_ID,
  REFERENCES,
  SUMMARY,
  sectionById,
  TRANSLATION,
  translate,
} from "./client-support"

function section(id: string, view: SentenceViewMode): string {
  return renderToStaticMarkup(
    createElement(SectionView, {
      section: sectionById(id),
      references: REFERENCES,
      view,
      t: translate,
    }),
  )
}

describe("bilingual sentences", () => {
  it("puts each English sentence directly above its Japanese translation", () => {
    const html = section("sec-study", "bilingual")
    const sentence =
      html.match(/<article[^>]*data-sentence-id="s000010"[^>]*>(.*?)<\/article>/)?.[1] ?? ""
    expect(sentence).toBe(
      '<p class="pr-english">Participants read faster.</p><p class="pr-japanese">参加者はより速く読んだ。</p>',
    )
    const order = [
      "Participants read faster.",
      "参加者はより速く読んだ。",
      "Figure 2: Reading time.",
    ].map((text) => html.indexOf(text))
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })

  it("shows only English or only Japanese in the single-language modes", () => {
    const english = section("sec-study", "english")
    expect(english).toContain("Participants read faster.")
    expect(english).not.toContain("参加者")
    expect(english).not.toContain(translate("translationPending"))
    const japanese = section("sec-study", "japanese")
    expect(japanese).toContain("参加者はより速く読んだ。")
    expect(japanese).not.toContain("Participants read faster.")
  })

  it("keeps pending translations visible as pending, never as empty text", () => {
    for (const view of ["bilingual", "japanese"] as const) {
      const html = section("sec-study", view)
      expect(html).toContain('data-translation-pending=""')
      expect(html).toContain(translate("translationPending"))
    }
  })

  it("marks captions and renders equations and code untranslated", () => {
    const html = section("sec-study", "japanese")
    expect(html).toContain('data-role="caption"')
    expect(html).toContain("t = \\frac{w}{r}")
    expect(html).toContain("print(&#x27;hi&#x27;)")
    expect(html).toContain(translate("equation"))
    expect(html).toContain(translate("code"))
  })

  it("renders references verbatim in the original language", () => {
    const html = section("sec-refs", "japanese")
    expect(html).toContain("A. Author. Prior work on reading. 2020.")
    expect(html).toContain("B. Writer. Another study. 2021.")
    expect(html).toContain(translate("referencesOriginal"))
    expect(html).not.toContain("pr-japanese")
  })

  it("titles a section with its bucket and original heading", () => {
    const html = renderToStaticMarkup(
      createElement(SectionView, {
        section: sectionById("sec-study"),
        references: REFERENCES,
        view: "bilingual",
        t: (key, params) =>
          ja[key as keyof typeof ja].replace(/\{(\w+)\}/g, (_, name: string) =>
            String(params?.[name]),
          ),
      }),
    )
    expect(html).toContain("実験（原文: 5. User Study）")
  })
})

describe("Ochiai order", () => {
  it("sorts by the frozen bucket order and keeps source order within a bucket", () => {
    expect(orderedSections(detail().sections).map((entry) => entry.originalHeading)).toEqual([
      "Abstract",
      "6. Conclusion",
      "4. Pilot",
      "5. User Study",
      "1. Introduction",
      "References",
    ])
  })

  it("renders the TOC in that order with original headings and opens Abstract first", async () => {
    const sections = createSectionStore(fakeBridge())
    sections.ensure(PAPER_ID, "sec-abstract")
    await flush()
    const html = renderToStaticMarkup(
      createElement(ReaderView, {
        detail: detail(),
        sections,
        sectionState: sections.getSnapshot(),
        view: "bilingual",
        t: translate,
      }),
    )
    const headings = [...html.matchAll(/class="pr-toc-heading"[^>]*>([^<]*)</g)].map(
      (match) => match[1],
    )
    expect(headings).toEqual([
      "Original heading: Abstract",
      "Original heading: 6. Conclusion",
      "Original heading: 4. Pilot",
      "Original heading: 5. User Study",
      "Original heading: 1. Introduction",
      "Original heading: References",
    ])
    expect(html).toContain("This is a study.")
    expect(html).toContain('aria-current="location"')
  })

  it("derives TOC counts from a loaded section when available", () => {
    const toc = detail().sections.find((entry) => entry.id === "sec-study")
    if (toc === undefined) throw new Error("fixture")
    expect(sectionCounts(toc, null)).toEqual({ translated: 1, total: 2 })
    const loaded = sectionById("sec-study")
    const updated = {
      ...loaded,
      blocks: loaded.blocks.map((block) =>
        block.kind === "sentence" ? { ...block, ja: "訳" } : block,
      ),
    }
    expect(sectionCounts(toc, updated)).toEqual({ translated: 2, total: 2 })
  })
})

describe("controls and progress", () => {
  it("offers the three view modes with the current one pressed", () => {
    const html = renderToStaticMarkup(
      createElement(ViewToggle, {
        preferences: { setView: vi.fn() } as never,
        value: "english",
        t: (key) => ja[key as keyof typeof ja],
      }),
    )
    expect([...html.matchAll(/<button[^>]*>([^<]*)</g)].map((match) => match[1])).toEqual([
      "対訳",
      "English",
      "日本語のみ",
    ])
    expect(html.match(/aria-pressed="true"[^>]*>([^<]*)</)?.[1]).toBe("English")
  })

  it("shows translation progress and Retry only after a failure", () => {
    const running = renderToStaticMarkup(
      createElement(TranslationStatus, {
        translation: TRANSLATION,
        onRetry: vi.fn(),
        t: translate,
      }),
    )
    expect(running).toContain(translate("translationProgress", { completed: 3, total: 5 }))
    expect(running).not.toContain(translate("retryTranslation"))
    const failed = renderToStaticMarkup(
      createElement(TranslationStatus, {
        translation: { ...TRANSLATION, status: "error", error: "adapter missing" },
        onRetry: vi.fn(),
        t: translate,
      }),
    )
    expect(failed).toContain("Translation failed: adapter missing")
    expect(failed).toContain(translate("retryTranslation"))
  })

  it("lists library papers with source and export path", () => {
    const html = renderToStaticMarkup(
      createElement(LibraryView, {
        papers: [{ ...SUMMARY, markdownPath: "/home/u/papers/2024_ochiai_x.md" }],
        selectedId: PAPER_ID,
        onSelect: vi.fn(),
        t: translate,
      }),
    )
    expect(html).toContain("Sentence Aligned Reading")
    expect(html).toContain("https://arxiv.org/abs/2401.00001")
    expect(html).toContain("/home/u/papers/2024_ochiai_x.md")
    expect(html).toContain('aria-current="page"')
  })
})

describe("page", () => {
  function page(storage = memoryStorage()) {
    const bridge = fakeBridge()
    const controller = createPaperReaderController({
      bridge,
      layout: { selectPanel: vi.fn() },
      t: translate,
      storage,
      notifications: undefined,
    })
    controller.start()
    const render = () =>
      renderToStaticMarkup(
        createElement(PaperReaderPage, {
          bridge,
          library: controller.library,
          selection: controller.selection,
          paper: controller.paper,
          sections: controller.sections,
          memo: controller.memo,
          clock: controller.clock,
          preferences: controller.preferences,
          locale: { getSnapshot: () => "en", subscribe: () => () => {} },
          t: translate,
        }),
      )
    return { bridge, controller, render }
  }

  it("shows the opening forms and library when no paper is selected", () => {
    const { render, controller } = page()
    const html = render()
    expect(html).toContain(translate("openPaperTitle"))
    expect(html).toContain(translate("pdfPath"))
    expect(html).toContain(translate("uploadPdf"))
    expect(html).toContain(translate("keywordPlaceholder"))
    controller.dispose()
  })

  it("shows loading, then reader, timer, progress, export, and the memo drawer", () => {
    const { render, bridge, controller } = page(
      memoryStorage({ "paper-reader.selected-paper.v1": PAPER_ID }),
    )
    expect(render()).toContain(translate("loading"))
    bridge.paperWatches[0]?.emit({ kind: "detail", value: detail() })
    const html = render()
    expect(html).toContain("Sentence Aligned Reading")
    expect(html).toContain(translate("contents"))
    expect(html).toContain(translate("exportMarkdown"))
    expect(html).toContain(translate("timer"))
    expect(html).toContain(translate("translationProgress", { completed: 3, total: 5 }))
    expect(html.match(/<textarea/g)).toHaveLength(6)
    controller.dispose()
  })

  it("shows a load error with a way back to the library", () => {
    const { render, bridge, controller } = page(
      memoryStorage({ "paper-reader.selected-paper.v1": PAPER_ID }),
    )
    bridge.paperWatches[0]?.error({ code: "paper_not_found", message: "gone" })
    const html = render()
    expect(html).toContain("Could not load the paper: gone")
    expect(html).toContain(translate("showLibrary"))
    controller.dispose()
  })
})
