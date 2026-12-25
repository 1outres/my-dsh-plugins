import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { en } from "../src/client/i18n"
import { RemoteToolView } from "../src/client/RemoteToolView"
import type { PromptBridge, Translate } from "../src/client/types"

const t: Translate = (key) => en[key] ?? key

function bridge(waiting: boolean): PromptBridge {
  return {
    waiting: () => waiting,
    isOpen: () => false,
    subscribe: () => () => {},
    answer: () => Promise.resolve(),
    dispose: () => {},
  }
}

function render(waiting: boolean): string {
  return renderToStaticMarkup(
    createElement(RemoteToolView, {
      phase: "start",
      block: {},
      callId: "call-1",
      toolName: "remote_exec",
      bridge: bridge(waiting),
      t,
    }),
  )
}

describe("remote tool row", () => {
  it("keeps the normal row and shows the waiting badge while its prompt is open", () => {
    const html = render(true)
    expect(html).toContain(t("title.remote_exec"))
    expect(html).toContain(t("state.waiting"))
    expect(html).not.toContain("remote-composer")
  })

  it("shows the running badge while the call runs without a prompt", () => {
    const html = render(false)
    expect(html).toContain(t("state.running"))
    expect(html).not.toContain(t("state.waiting"))
  })
})
