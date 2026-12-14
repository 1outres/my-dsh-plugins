import { createElement, isValidElement, type ReactElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { apply, inject, PANEL_ID } from "../src/client/index"
import {
  openFromToolLink,
  PaperReaderToolLink,
  toolReceipt,
} from "../src/client/PaperReaderToolLink"
import type {
  ClientContext,
  PaperReaderToolProps,
  SlotRegistration,
  ToolResultBlock,
} from "../src/client/types"
import { PAPER_READER_TOOL } from "../src/shared/tool"
import { translate } from "./client-support"

const OPEN_TEXT = [
  'Opened "Sentence Aligned Reading" in Paper reader.',
  "Paper id: p-42",
  "Translation: 0/120 sentences; extraction is complete and remaining batches continue in the background.",
  "Open: paper-reader://open/p-42",
  "Use the Open paper link in this tool result. Do not summarize or paraphrase the paper in chat.",
].join("\n")

function result(text: string, isError = false): ToolResultBlock {
  return { kind: "tool-result", content: [{ type: "text", text }], isError }
}

function props(phase: PaperReaderToolProps["phase"], block: object): PaperReaderToolProps {
  return { phase, block, t: translate, selectPaper: vi.fn(), openPanel: vi.fn() }
}

describe("tool receipt", () => {
  it("renders a running row before the result", () => {
    for (const phase of ["preparing", "start"] as const) {
      expect(renderToStaticMarkup(createElement(PaperReaderToolLink, props(phase, {})))).toContain(
        translate("toolRunning"),
      )
    }
  })

  it("renders the opener from the durable open result", () => {
    const html = renderToStaticMarkup(
      createElement(PaperReaderToolLink, props("result", result(OPEN_TEXT))),
    )
    expect(html).toContain('href="paper-reader://open/p-42"')
    expect(html).toContain(translate("openInPanel"))
    expect(html).toContain("Opened &quot;Sentence Aligned Reading&quot; in Paper reader.")
  })

  it("renders search, status, and export receipts without an opener", () => {
    for (const text of [
      "Found 2 paper candidates. Ask the user to choose; do not choose for them.\n\n1. A (2024) — B\n   URL: https://arxiv.org/abs/1",
      "Paper: A\nPaper id: p-1\nState: running 3/5",
      'Saved "A" to /home/u/papers/a.md.',
    ]) {
      const html = renderToStaticMarkup(
        createElement(PaperReaderToolLink, props("result", result(text))),
      )
      expect(html).not.toContain("paper-reader://open/")
      expect(html).not.toContain(translate("openInPanel"))
      expect(toolReceipt(result(text)).paperId).toBeNull()
    }
  })

  it("renders failures without an opener even when the text contains one", () => {
    const html = renderToStaticMarkup(
      createElement(PaperReaderToolLink, props("result", result(`paywalled\n${OPEN_TEXT}`, true))),
    )
    expect(html).toContain(translate("toolFailed"))
    expect(html).toContain("data-failed")
    expect(html).not.toContain('href="paper-reader://open/')
  })

  it("selects the paper, prevents navigation, and opens the panel on click", () => {
    const event = { preventDefault: vi.fn() }
    const owner = props("result", result(OPEN_TEXT))
    openFromToolLink(event, "p-42", owner)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(owner.selectPaper).toHaveBeenCalledWith("p-42")
    expect(owner.openPanel).toHaveBeenCalled()
  })
})

describe("client registration", () => {
  const styles: { removed: boolean; textContent: string }[] = []
  beforeEach(() => {
    styles.length = 0
    vi.stubGlobal("document", {
      createElement: () => {
        const tag = {
          dataset: {},
          textContent: "",
          removed: false,
          remove: () => (tag.removed = true),
        }
        styles.push(tag)
        return tag
      },
      head: { append: () => {} },
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function harness() {
    const registrations: { options: SlotRegistration; component: unknown; disposed: boolean }[] = []
    const effects: { label?: string; dispose?: () => void }[] = []
    const dictionaries: string[] = []
    const selectPanel = vi.fn()
    const unmount = vi.fn(async () => {})
    const ctx: ClientContext = {
      effect(run, label) {
        const dispose = run()
        effects.push({ label, dispose })
      },
      get: () => undefined,
      slots: {
        inject: (_key, register) => register(),
        register(options, component) {
          const entry = { options, component, disposed: false }
          registrations.push(entry)
          return () => {
            entry.disposed = true
          }
        },
      },
      locale: {
        getSnapshot: () => ({ active: "en" }),
        subscribe: () => () => {},
        register(namespace) {
          dictionaries.push(namespace)
          return () => {}
        },
        bind: () => translate,
      },
      remote: { $mount: vi.fn(async () => unmount) },
      layout: { selectPanel },
    }
    return { ctx, registrations, effects, dictionaries, selectPanel }
  }

  it("injects the Cordis services it uses", () => {
    expect(inject).toEqual([
      "slots",
      "locale",
      "remote",
      "layout",
      "sessions",
      "uiWorkspace",
      "remote.session",
    ])
  })

  it("registers the page, sidebar entry, and keyed chat tool view", () => {
    const h = harness()
    apply(h.ctx)
    expect(h.dictionaries).toEqual(["paper-reader"])
    expect(h.registrations.map((entry) => entry.options)).toEqual([
      expect.objectContaining({ name: "main", key: PANEL_ID, locale: "paper-reader" }),
      expect.objectContaining({
        name: "sidebar.panellist",
        id: PANEL_ID,
        order: 30,
        locale: "paper-reader",
      }),
      expect.objectContaining({
        name: "tool.call.toolview",
        key: PAPER_READER_TOOL,
        locale: "paper-reader",
      }),
    ])
    const sidebar = h.registrations[1]?.options
    expect(typeof sidebar?.label === "function" ? sidebar.label() : sidebar?.label).toBe(
      "Paper reader",
    )
    expect(styles).toHaveLength(1)
    for (const effect of h.effects.reverse()) effect.dispose?.()
    expect(h.registrations.every((entry) => entry.disposed)).toBe(true)
    expect(styles[0]?.removed).toBe(true)
  })

  it("wires the tool link to the selection store and selectPanel", () => {
    const h = harness()
    apply(h.ctx)
    const view = h.registrations[2]?.component as (p: object) => ReactElement
    const element = view({
      phase: "result",
      block: result(OPEN_TEXT),
      callId: "c1",
      toolName: PAPER_READER_TOOL,
    })
    const tree = PaperReaderToolLink(element.props as PaperReaderToolProps)
    const anchor = (tree.props.children as unknown[])
      .flat()
      .find((child): child is ReactElement => isValidElement(child) && child.type === "a")
    if (anchor === undefined) throw new Error("no opener link rendered")
    const event = { preventDefault: vi.fn() }
    ;(anchor.props as { onClick: (e: typeof event) => void }).onClick(event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(h.selectPanel).toHaveBeenCalledWith(PANEL_ID)
    const page = h.registrations[0]?.options.inject?.() as {
      selection: { getSnapshot(): string | null }
    }
    expect(page.selection.getSnapshot()).toBe("p-42")
    for (const effect of h.effects.reverse()) effect.dispose?.()
  })
})
