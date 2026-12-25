import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { en } from "../src/client/i18n"
import { pendingCopyOf, RemotePendingInteraction } from "../src/client/pending"
import { RemotePendingCard } from "../src/client/RemotePendingCard"
import type { RemotePromptRequest, SshTarget } from "../src/shared/types"

const target: SshTarget = {
  name: "web1",
  transport: "ssh",
  kind: "linux",
  host: "web1.lab",
  sshOptions: [],
  secrets: ["login"],
  initCommands: [],
}

const t = (key: string): string => en[key] ?? key

function render(kind: RemotePromptRequest["kind"]): string {
  const prompt: RemotePromptRequest = {
    id: "p1",
    sessionId: "session-1",
    callId: "call-1",
    kind,
    title: "",
    target,
    fields: [{ name: "login", label: "Login password", masked: true }],
    ...(kind === "hostkey"
      ? { hostKey: { host: "web1.lab", algorithm: "ED25519", fingerprint: "SHA256:abc" } }
      : {}),
  }
  const pending = new RemotePendingInteraction(
    prompt,
    pendingCopyOf(prompt, t(`card.${kind}.title`)),
  )
  return renderToStaticMarkup(
    createElement(RemotePendingCard, {
      matched: pending,
      t,
      answer: async () => {},
      isOpen: () => true,
    }),
  )
}

describe("RemotePendingCard", () => {
  it("shows the waiting strip, title and a cancel button on a password card", () => {
    const html = render("secret")
    expect(html).toContain('class="remote-composer-strip"')
    expect(html).toContain(t("state.waiting"))
    expect(html).toContain(t("card.secret.title"))
    expect(html).toContain(t("card.cancel"))
    expect(html).toContain(t("card.secret.submit"))
    expect(html).not.toContain(t("card.register.reject"))
  })

  it("lets the user reject a registration with a reason", () => {
    const html = render("register")
    expect(html).toContain(t("card.register.title"))
    expect(html).toContain(t("card.register.reject"))
    expect(html).toContain(t("card.register.approve"))
    expect(html).toContain(t("card.reason"))
  })

  it("shows the host key details and both choices", () => {
    const html = render("hostkey")
    expect(html).toContain(t("card.hostkey.title"))
    expect(html).toContain(t("card.hostkey.accept"))
    expect(html).toContain(t("card.hostkey.reject"))
    expect(html).toContain("SHA256:abc")
  })

  it("does not focus an input when it appears", () => {
    expect(render("secret")).not.toMatch(/autofocus|tabindex/i)
  })
})
