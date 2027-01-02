import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SubscriptionSettingsController } from "../../src/client/controller"
import { en } from "../../src/client/i18n"
import { SettingsPage } from "../../src/client/SettingsPage"
import type { RemoteResult, SubscriptionRemote } from "../../src/client/types"
import type { SubscriptionStatus } from "../../src/contract"

function translator(dictionary: Record<string, string>) {
  return (key: string, params?: Record<string, unknown>): string =>
    (dictionary[key] ?? `missing:${key}`).replace(/\{(\w+)\}/g, (_match, name: string) =>
      String(params?.[name]),
    )
}

function status(
  state: SubscriptionStatus["state"],
  overrides: Partial<SubscriptionStatus> = {},
): SubscriptionStatus {
  return {
    state,
    email: state === "signed-in" ? "user@example.com" : null,
    pending:
      state === "signing-in"
        ? { authorizeUrl: "https://auth.openai.com/x", listening: true, expiresAt: 1 }
        : null,
    completing: false,
    hasSavedAccount: state !== "signed-out",
    models: [],
    hiddenModels: [],
    modelsError: null,
    lastError: null,
    notice: null,
    ...overrides,
  }
}

function ok(value: SubscriptionStatus): RemoteResult<SubscriptionStatus> {
  return { ok: true, value }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function buttonMarkup(html: string, label: string): string | undefined {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return new RegExp(`<button[^>]*>${escaped}</button>`, "u").exec(html)?.[0]
}

function inputMarkup(html: string): string | undefined {
  return /<input[^>]*id="dsh-chatgpt-callback-url"[^>]*>/u.exec(html)?.[0]
}

const controllers: SubscriptionSettingsController[] = []

async function controllerWith(value: SubscriptionStatus) {
  const remote = {
    status: vi.fn(async () => ok(value)),
    startSignIn: vi.fn(async () => ok(status("signing-in"))),
    completeSignIn: vi.fn(async () => ok(status("signed-in"))),
    cancelSignIn: vi.fn(async () => ok(status("signed-out"))),
    signOut: vi.fn(async () => ok(status("signed-out"))),
    refreshModels: vi.fn(async () => ok(status("signed-in"))),
  }
  const controller = new SubscriptionSettingsController({
    remote: remote as unknown as SubscriptionRemote,
    pollIntervalMs: 60_000,
  })
  controllers.push(controller)
  await controller.start()
  return { controller, remote }
}

function render(controller: SubscriptionSettingsController, dictionary = en): string {
  return renderToStaticMarkup(
    createElement(SettingsPage, { controller, t: translator(dictionary) }),
  )
}

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose()
})

describe("ChatGPT subscription settings page", () => {
  it("labels the callback field and announces the status", async () => {
    const { controller } = await controllerWith(status("signing-in"))
    const html = render(controller)
    expect(html).toContain('for="dsh-chatgpt-callback-url"')
    expect(html).toContain('id="dsh-chatgpt-callback-url"')
    expect(html).toContain('role="status"')
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain(en.statusSigningIn ?? "")
    expect(html).toContain(en.callbackLabel ?? "")
    expect(html).toContain(en.submitCallback ?? "")
    expect(html).toContain(en.openSignInPage ?? "")
    expect(html).toContain(en.otherDeviceHint ?? "")
    expect(html).toContain('type="text"')
    expect(html).toMatch(/inputmode="url"/iu)
    expect(html).not.toContain('type="url"')
    const input = inputMarkup(html)
    expect(input).toBeDefined()
    expect(input).not.toContain("aria-invalid")
    expect(input).not.toContain("aria-describedby")
  })

  it("shows the plugin error for a wrong callback in a text input", async () => {
    const { controller } = await controllerWith(
      status("signing-in", { lastError: "callback-invalid" }),
    )
    const html = render(controller)
    expect(html).toContain(en.errorCallbackInvalid ?? "")
    expect(html).toContain('type="text"')
    expect(html).toMatch(/inputmode="url"/iu)
  })

  it("links the callback input to the callback error text", async () => {
    for (const lastError of ["callback-invalid", "state-mismatch"] as const) {
      const { controller } = await controllerWith(status("signing-in", { lastError }))
      const html = render(controller)
      const input = inputMarkup(html)
      expect(input).toBeDefined()
      expect(input).toContain('aria-invalid="true"')
      expect(input).toContain('aria-describedby="dsh-chatgpt-callback-error"')
      expect(html).toContain('id="dsh-chatgpt-callback-error"')
    }
  })

  it("asks for confirmation before signing out", async () => {
    const { controller } = await controllerWith(status("signed-in"))
    expect(render(controller)).toContain(en.signOut ?? "")
    controller.requestSignOut()
    const confirming = render(controller)
    expect(confirming).toContain(en.signOutConfirm ?? "")
    expect(confirming).toContain(en.confirmSignOut ?? "")
    expect(confirming).toContain(en.keepSignedIn ?? "")
    controller.cancelSignOut()
    expect(render(controller)).not.toContain(en.signOutConfirm ?? "")
  })

  it("keeps the pasted url after a recoverable error and clears it on success", async () => {
    const { controller, remote } = await controllerWith(status("signing-in"))
    const url = "http://127.0.0.1:1455/auth/callback?code=abc"
    controller.setCallbackUrl(url)
    remote.completeSignIn.mockResolvedValueOnce(
      ok(status("signing-in", { lastError: "callback-invalid" })),
    )
    await controller.submitCallback()
    expect(render(controller)).toContain(`value="${url}"`)
    remote.completeSignIn.mockResolvedValueOnce(ok(status("signed-in")))
    await controller.submitCallback()
    expect(render(controller)).not.toContain(url)
  })

  it("shows the completing state while a sign-in finishes", async () => {
    const { controller } = await controllerWith(
      status("signing-in", { completing: true, pending: null }),
    )
    const html = render(controller)
    expect(html).toContain(en.finishingSignIn ?? "")
    expect(html).not.toContain(en.callbackLabel ?? "")
    expect(html).not.toContain(en.openSignInPage ?? "")
  })

  it("keeps Cancel while completing", async () => {
    const { controller } = await controllerWith(
      status("signing-in", { completing: true, pending: null }),
    )
    const html = render(controller)
    const cancel = buttonMarkup(html, en.cancel ?? "")
    expect(cancel).toBeDefined()
    expect(cancel).not.toContain("disabled")
    expect(html).toContain(en.finishingSignIn ?? "")
  })

  it("keeps Cancel enabled while a paste completion is in flight", async () => {
    const { controller, remote } = await controllerWith(status("signing-in"))
    const gate = deferred<RemoteResult<SubscriptionStatus>>()
    remote.completeSignIn.mockReturnValueOnce(gate.promise)
    controller.setCallbackUrl("http://127.0.0.1:1455/auth/callback?code=abc")
    const completion = controller.submitCallback()
    expect(controller.getSnapshot().busy).toBe(true)
    const html = render(controller)
    const input = inputMarkup(html)
    expect(input).toBeDefined()
    expect(input).toMatch(/readonly/iu)
    expect(input).not.toContain("disabled")
    const submit = buttonMarkup(html, en.submitCallback ?? "")
    expect(submit).toBeDefined()
    expect(submit).toContain("disabled")
    const cancel = buttonMarkup(html, en.cancel ?? "")
    expect(cancel).toBeDefined()
    expect(cancel).not.toContain("disabled")
    gate.resolve(ok(status("signing-in")))
    await completion
  })

  it("wraps long email and error text at phone width", async () => {
    const email = "a-very-long-email-address-for-a-phone-width-check@example.com"
    const signedIn = await controllerWith(status("signed-in", { email }))
    const signedInHtml = render(signedIn.controller)
    expect(signedInHtml).toContain(email)
    expect(signedInHtml).toContain("overflow-wrap:anywhere")
    const invalid = await controllerWith(
      status("sign-in-expired", { lastError: "stored-sign-in-invalid" }),
    )
    const invalidHtml = render(invalid.controller)
    expect(invalidHtml).toContain(en.errorStoredSignInInvalid ?? "")
    expect(invalidHtml).toContain("overflow-wrap:anywhere")
  })

  it("offers sign out for a sign-in-expired saved account", async () => {
    const { controller } = await controllerWith(
      status("sign-in-expired", { lastError: "stored-sign-in-invalid" }),
    )
    const html = render(controller)
    expect(html).toContain(en.errorStoredSignInInvalid ?? "")
    expect(buttonMarkup(html, en.continueWithChatgpt ?? "")).toBeDefined()
    expect(buttonMarkup(html, en.useAnotherAccount ?? "")).toBeDefined()
    expect(buttonMarkup(html, en.signOut ?? "")).toBeDefined()
  })

  it("shows the revocation notice with a link to ChatGPT settings", async () => {
    const { controller } = await controllerWith(
      status("signed-out", { notice: "revocation-unconfirmed" }),
    )
    const html = render(controller)
    expect(html).toContain(en.noticeRevocationUnconfirmed ?? "")
    expect(html).toContain('href="https://chatgpt.com/settings"')
    expect(html).toContain(en.openChatgptSettings ?? "")
  })

  it("uses a visible focus style and no inline outline none", async () => {
    const { controller } = await controllerWith(status("signed-in"))
    const html = render(controller)
    expect(html).toContain('class="dsh-chatgpt-subscription"')
    expect(html).toContain(":focus-visible")
    expect(html).toContain("outline: 2px solid")
    expect(html).not.toContain("outline:none")
    expect(html).not.toContain("outline: none")
  })

  it("makes the signed-in status focusable and shows the email", async () => {
    const { controller } = await controllerWith(status("signed-in"))
    const html = render(controller)
    expect(html).toContain("user@example.com")
    expect(html).toMatch(/tabindex="-1"[^>]*>/u)
  })
})
