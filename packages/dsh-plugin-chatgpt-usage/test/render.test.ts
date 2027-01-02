import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { en } from "../src/client/i18n"
import { createUsageStore } from "../src/client/store"
import type { UsageBridge } from "../src/client/types"
import { UsageFooter } from "../src/client/UsageFooter"
import { UsagePopover } from "../src/client/UsagePopover"
import { UsageSettings } from "../src/client/UsageSettings"
import type { UsageSnapshot, UsageStatus } from "../src/shared/contract"

vi.mock("@deepseek-ai/dsh-client-ui-primitives/client", () => ({
  writeClipboard: vi.fn(async () => true),
}))

function translator(dict: Record<string, string>) {
  return (key: string, params?: Record<string, unknown>): string => {
    let text = dict[key] ?? key
    for (const [name, value] of Object.entries(params ?? {})) {
      text = text.replaceAll(`{${name}}`, String(value))
    }
    return text
  }
}

const t = translator(en)
const HOUR = 3_600_000
const MINUTE = 60_000
const NOW = new Date(2026, 10, 23, 19, 0).getTime()

const SNAPSHOT: UsageSnapshot = {
  observedAt: NOW - 3 * MINUTE,
  windows: [
    {
      usedPercent: 42,
      durationMins: 300,
      resetsAt: NOW + 2 * HOUR + 13 * MINUTE,
    },
    {
      usedPercent: 18,
      durationMins: 10080,
      resetsAt: new Date(2026, 10, 23, 19, 59).getTime(),
    },
  ],
  credits: { hasCredits: true, unlimited: false, balance: "12.5" },
  planType: "pro",
}

const READY: UsageStatus = {
  state: "ready",
  codexAccount: "signed-in",
  codexEmail: "codex@example.com",
  chatgptEmail: "user@example.com",
  accountMismatch: true,
  pendingLogin: null,
  snapshot: SNAPSHOT,
  stale: false,
  lastLoginError: null,
  lastReadError: null,
  notice: null,
}

function bridgeFor(status: UsageStatus | null, connected = true): UsageBridge {
  const store = createUsageStore()
  if (connected) store.receive(status === null ? { kind: "empty" } : { kind: "status", status })
  return {
    store,
    refresh: vi.fn(async () => ({ ok: true as const, status })),
    openPopover: vi.fn(async () => ({ ok: true as const, status })),
    startLogin: vi.fn(async () => ({ ok: true as const, status })),
    cancelLogin: vi.fn(async () => ({ ok: true as const, status })),
    logout: vi.fn(async () => ({ ok: true as const, status })),
    dispose() {},
  }
}

function renderFooter(
  status: UsageStatus | null,
  options: {
    wide?: boolean
    now?: number
    defaultOpen?: boolean
    openSettings?: () => void
    connected?: boolean
  } = {},
): string {
  return renderToStaticMarkup(
    createElement(UsageFooter, {
      wide: options.wide ?? true,
      bridge: bridgeFor(status, options.connected ?? true),
      openSettings: options.openSettings,
      t,
      locale: "en-US",
      now: options.now ?? NOW,
      defaultOpen: options.defaultOpen ?? false,
    }),
  )
}

function renderPopover(status: UsageStatus | null, openSettings = vi.fn()): string {
  return renderToStaticMarkup(
    createElement(UsagePopover, {
      now: NOW,
      t,
      locale: "en-US",
      status,
      refresh: async () => ({ ok: true, status }),
      openSettings,
    }),
  )
}

function renderSettings(
  status: UsageStatus | null,
  options: { now?: number; defaultConfirmingSignOut?: boolean } = {},
): string {
  return renderToStaticMarkup(
    createElement(UsageSettings, {
      bridge: bridgeFor(status),
      t,
      now: options.now ?? NOW,
      defaultConfirmingSignOut: options.defaultConfirmingSignOut ?? false,
    }),
  )
}

describe("the sidebar footer row", () => {
  it("renders nothing until the Host stream connects", () => {
    expect(renderFooter(READY, { connected: false })).toBe("")
  })

  it("shows the mark and a dash before the first status", () => {
    const html = renderFooter(null)
    expect(html).toContain('aria-label="ChatGPT usage"')
    expect(html).toContain('class="dsh-gu-mark"')
    expect(html).toContain('width="16"')
    expect(html).toContain('height="16"')
    expect(html).toContain(">—<")
  })

  it("shows the most used window first and the other window percent after it", () => {
    const html = renderFooter(READY)
    expect(html).not.toContain('data-rail=""')
    expect(html).toContain("dsh-gu-footer-primary")
    expect(html).toContain('class="dsh-gu-label">5 hours<')
    expect(html).toContain('class="dsh-gu-percent">42%<')
    expect(html).toContain('class="dsh-gu-when">2h 13m<')
    expect(html).toContain("dsh-gu-footer-secondary")
    expect(html).toContain("· 7 days 18%")
    expect(html.indexOf(">5 hours<")).toBeLessThan(html.indexOf("· 7 days"))
  })

  it("uses the seven-day window first when it is the most used", () => {
    const status = {
      ...READY,
      snapshot: {
        ...SNAPSHOT,
        windows: [
          { usedPercent: 20, durationMins: 300, resetsAt: NOW + HOUR },
          { usedPercent: 60, durationMins: 10080, resetsAt: NOW + HOUR },
        ],
      },
    }
    const html = renderFooter(status)
    expect(html).toContain('class="dsh-gu-label">7 days<')
    expect(html).toContain('class="dsh-gu-percent">60%<')
    expect(html).toContain("· 5 hours 20%")
  })

  it("uses the seven-day window first when the account has no five-hour window", () => {
    const sevenDay = SNAPSHOT.windows[1]
    if (sevenDay === undefined) throw new Error("missing seven-day window")
    const status = {
      ...READY,
      snapshot: { ...SNAPSHOT, windows: [sevenDay] },
    }
    const html = renderFooter(status)
    expect(html).toContain('class="dsh-gu-label">7 days<')
    expect(html).not.toContain("dsh-gu-footer-secondary")
  })

  it("shows a dash for a passed reset", () => {
    const status = {
      ...READY,
      snapshot: {
        ...SNAPSHOT,
        windows: [{ usedPercent: 50, durationMins: 300, resetsAt: NOW - 1_000 }],
      },
    }
    const html = renderFooter(status)
    expect(html).toContain(">—<")
    expect(html).not.toContain(">50%<")
    expect(html).not.toContain("dsh-gu-when")
    expect(html).not.toContain("dsh-gu-percent")
  })

  it("puts each window and the update age in the button tooltip", () => {
    const html = renderFooter(READY)
    expect(html).toContain("5 hours 42% · 11/23 21:13")
    expect(html).toContain("7 days 18% · 11/23 19:59")
    expect(html).toContain("updated 3m ago")
  })

  it("shows a ring and no text in the rail", () => {
    const html = renderFooter(READY, { wide: false })
    expect(html).toContain('data-rail=""')
    expect(html).toContain("dsh-gu-ring")
    expect(html).toContain("dsh-gu-ring-cell")
    expect(html).toContain('aria-label="ChatGPT usage"')
    expect(html).not.toContain("dsh-gu-footer-text")
    expect(html).not.toContain("dsh-gu-label")
    expect(html).toContain("5 hours 42% · 11/23 21:13")
  })

  it("stays small and quiet when Codex is missing or signed out", () => {
    const missing = renderFooter({
      ...READY,
      state: "codex-not-found",
      snapshot: SNAPSHOT,
    })
    expect(missing).toContain('class="dsh-gu-mark"')
    expect(missing).toContain(">—<")
    expect(missing).not.toContain("dsh-gu-meter")
    expect(missing).toContain("The Codex CLI was not found")
    const signedOut = renderFooter({
      ...READY,
      state: "signed-out",
      snapshot: null,
      codexEmail: null,
    })
    expect(signedOut).not.toContain("dsh-gu-meter")
    expect(signedOut).toContain("Codex is not signed in")
  })

  it("stays small and quiet while loading", () => {
    const html = renderFooter({
      ...READY,
      state: "loading",
      codexEmail: null,
      snapshot: null,
    })
    expect(html).not.toContain("dsh-gu-meter")
    expect(html).toContain("Loading ChatGPT usage")
  })

  it("keeps the last snapshot when a read fails", () => {
    const html = renderFooter({
      ...READY,
      state: "error",
      stale: true,
      lastReadError: "read-failed",
    })
    expect(html).toContain("dsh-gu-meter")
    expect(html).toContain('class="dsh-gu-percent">42%<')
  })

  it("renders the popover only while it is open", () => {
    expect(renderFooter(READY)).not.toContain('data-usage-popover=""')
    expect(renderFooter(READY, { defaultOpen: true })).toContain('data-usage-popover=""')
  })
})

describe("the usage popover", () => {
  it("lists each window by name, percent and reset time", () => {
    const html = renderPopover(READY)
    expect(html).toContain('role="dialog"')
    expect(html).toContain('aria-label="ChatGPT usage"')
    expect(html).toContain('class="dsh-gu-material" aria-hidden="true"')
    expect(html).toContain('class="dsh-gu-row-name">5 hours<')
    expect(html).toContain('class="dsh-gu-row-name">7 days<')
    expect(html.indexOf(">5 hours<")).toBeLessThan(html.indexOf(">7 days<"))
    expect(html).toContain('class="dsh-gu-row-value">42%<')
    expect(html).toContain('class="dsh-gu-row-when">11/23 21:13<')
    expect(html).toContain('class="dsh-gu-row-when">11/23 19:59<')
  })

  it("shows credits, plan, data age, refresh, the usage link and settings", () => {
    const html = renderPopover(READY)
    expect(html).toContain('class="dsh-gu-info-name">Credits<')
    expect(html).toContain('class="dsh-gu-info-value">12.5<')
    expect(html).toContain('class="dsh-gu-info-name">Plan<')
    expect(html).toContain('class="dsh-gu-info-value">Pro<')
    expect(html).toContain("updated 3m ago")
    expect(html).toContain(">Refresh<")
    expect(html).toContain('href="https://chatgpt.com/settings/usage"')
    expect(html).toContain(">Open ChatGPT usage<")
    expect(html).toContain(">Open Settings<")
  })

  it("hides credits when the account has none", () => {
    const html = renderPopover({
      ...READY,
      snapshot: { ...SNAPSHOT, credits: { hasCredits: false, unlimited: false, balance: null } },
    })
    expect(html).not.toContain('class="dsh-gu-info-name">Credits<')
  })

  it("warns about an account mismatch with both emails", () => {
    const html = renderPopover(READY)
    expect(html).toContain("Codex is signed in as codex@example.com")
    expect(html).toContain("ChatGPT subscription is user@example.com")
    expect(html).toContain("dsh-gu-warning")
  })

  it("shows stale and error text while keeping the last snapshot", () => {
    const html = renderPopover({
      ...READY,
      state: "error",
      stale: true,
      lastReadError: "read-failed",
    })
    expect(html).toContain("Showing older data.")
    expect(html).toContain("The usage read failed.")
    expect(html).toContain('class="dsh-gu-row-name">5 hours<')
  })

  it("shows the reason, usage link and settings for a signed-out Codex", () => {
    const html = renderPopover({
      ...READY,
      state: "signed-out",
      codexAccount: "signed-out",
      codexEmail: null,
      snapshot: null,
    })
    expect(html).toContain("Codex is not signed in")
    expect(html).toContain('href="https://chatgpt.com/settings/usage"')
    expect(html).toContain(">Open Settings<")
    expect(html).not.toContain("dsh-gu-row")
  })

  it("shows the reason and settings for a missing Codex", () => {
    const html = renderPopover({
      ...READY,
      state: "codex-not-found",
      snapshot: null,
    })
    expect(html).toContain("The Codex CLI was not found")
    expect(html).toContain(">Open Settings<")
  })

  it("shows a loading reason", () => {
    const html = renderPopover({
      ...READY,
      state: "loading",
      codexEmail: null,
      snapshot: null,
    })
    expect(html).toContain("Loading ChatGPT usage")
  })

  it("shows a logout notice", () => {
    const html = renderPopover({
      ...READY,
      state: "signed-out",
      codexAccount: "signed-out",
      codexEmail: null,
      snapshot: null,
      notice: "logout-failed",
    })
    expect(html).toContain("Codex did not confirm sign-out")
  })
})

describe("the settings section", () => {
  it("explains the second login, storage, emails and actions", () => {
    const html = renderSettings(READY)
    expect(html).toContain("ChatGPT usage")
    expect(html).toContain("cannot read plan usage")
    expect(html).toContain("may allow more")
    expect(html).toContain("~/.codex")
    expect(html).toContain("Codex email")
    expect(html).toContain("codex@example.com")
    expect(html).toContain("ChatGPT subscription email")
    expect(html).toContain("user@example.com")
    expect(html).toContain("Sign in with Codex")
    expect(html).toContain("Sign out of Codex")
    expect(html).toContain("Codex is signed in as codex@example.com")
    expect(html).toContain('role="status"')
    expect(html).toContain('aria-live="polite"')
  })

  it("offers sign-in when Codex is signed out", () => {
    const html = renderSettings({
      ...READY,
      state: "signed-out",
      codexAccount: "signed-out",
      codexEmail: null,
      snapshot: null,
    })
    expect(html).toContain("Sign in with Codex")
    expect(html).not.toContain("Sign out of Codex")
  })

  it("shows a loading status while the first read runs", () => {
    const html = renderSettings({
      ...READY,
      state: "loading",
      codexEmail: null,
      snapshot: null,
    })
    expect(html).toContain("Loading ChatGPT usage")
  })

  it("shows a waiting text with Cancel while the login code is starting", () => {
    const html = renderSettings({
      ...READY,
      state: "signing-in",
      pendingLogin: null,
    })
    expect(html).toContain("Waiting for the Codex sign-in code")
    expect(html).toContain("Cancel sign-in")
  })

  it("shows the device code, link, copy button, time left and cancel", () => {
    const html = renderSettings({
      ...READY,
      state: "signing-in",
      pendingLogin: {
        verificationUrl: "https://auth.openai.com/codex/device",
        userCode: "ABCD-1234",
        expiresAt: NOW + 14 * MINUTE,
      },
    })
    expect(html).toContain('href="https://auth.openai.com/codex/device"')
    expect(html).toContain('value="ABCD-1234"')
    expect(html).toMatch(/readonly=""/iu)
    expect(html).toContain("Copy code")
    expect(html).toContain("Code expires in 14m")
    expect(html).toContain("Cancel sign-in")
  })

  it("shows the last minute and clamps the countdown to fifteen minutes", () => {
    const lastMinute = renderSettings({
      ...READY,
      state: "signing-in",
      pendingLogin: {
        verificationUrl: "https://auth.openai.com/codex/device",
        userCode: "ABCD-1234",
        expiresAt: NOW + 59_000,
      },
    })
    expect(lastMinute).toContain("Code expires in less than a minute")
    const skewed = renderSettings({
      ...READY,
      state: "signing-in",
      pendingLogin: {
        verificationUrl: "https://auth.openai.com/codex/device",
        userCode: "ABCD-1234",
        expiresAt: NOW + 16 * MINUTE,
      },
    })
    expect(skewed).toContain("Code expires in 15m")
  })

  it("shows an expired device code", () => {
    const html = renderSettings({
      ...READY,
      state: "signing-in",
      pendingLogin: {
        verificationUrl: "https://auth.openai.com/codex/device",
        userCode: "ABCD-1234",
        expiresAt: NOW - 1,
      },
    })
    expect(html).toContain("The code expired. Cancel and start again.")
  })

  it("tells the user what to do when Codex is missing or unsupported", () => {
    const missing = renderSettings({
      ...READY,
      state: "codex-not-found",
      snapshot: null,
      codexEmail: null,
    })
    expect(missing).toContain("Install the official Codex CLI")
    expect(missing).toContain("command")
    expect(missing).toContain("Check again")
    expect(missing).not.toContain(">Codex sign-in<")
    const unsupported = renderSettings({
      ...READY,
      state: "codex-unsupported",
      snapshot: null,
      codexEmail: null,
    })
    expect(unsupported).toContain("Update the Codex CLI")
    expect(unsupported).not.toContain(">Codex sign-in<")
  })

  it("uses its own signed-out and signing-in text inside Settings", () => {
    const signedOut = renderSettings({
      ...READY,
      state: "signed-out",
      codexAccount: "signed-out",
      codexEmail: null,
      snapshot: null,
    })
    expect(signedOut).toContain("Codex is not signed in.")
    expect(signedOut).not.toContain("under ChatGPT usage in Settings")
    const signingIn = renderSettings({
      ...READY,
      state: "signing-in",
      pendingLogin: {
        verificationUrl: "https://auth.openai.com/codex/device",
        userCode: "ABCD-1234",
        expiresAt: NOW + 14 * MINUTE,
      },
    })
    expect(signingIn).toContain("Signing in to Codex.")
    expect(signingIn).not.toContain("under ChatGPT usage in Settings")
  })

  it("asks for confirmation before signing out", () => {
    const html = renderSettings(READY, { defaultConfirmingSignOut: true })
    expect(html).toContain("Sign out of Codex?")
    expect(html).toContain("Confirm sign out")
    expect(html).toContain("Keep signed in")
  })

  it("shows a logout notice and the status error", () => {
    const html = renderSettings({
      ...READY,
      state: "signed-out",
      codexAccount: "signed-out",
      codexEmail: null,
      snapshot: null,
      notice: "logout-failed",
      lastLoginError: "login-timed-out",
    })
    expect(html).toContain("Codex did not confirm sign-out")
    expect(html).toContain("The Codex sign-in code expired")
  })

  it("wraps long text and stays within a narrow width", () => {
    const html = renderSettings(READY)
    expect(html).toContain("max-width:680px")
    expect(html).toContain("overflow-wrap:anywhere")
    expect(html).toContain("box-sizing:border-box")
  })

  it("shows the login and read errors in their own places", () => {
    const settings = renderSettings({
      ...READY,
      lastLoginError: "process-failed",
      lastReadError: "read-failed",
    })
    expect(settings).toContain('data-error="login"')
    expect(settings).toContain('data-error="read"')
    expect(settings).toContain("The Codex process could not start.")
    expect(settings).toContain("The usage read failed.")
    const popover = renderPopover({
      ...READY,
      lastLoginError: "process-failed",
      lastReadError: "read-failed",
    })
    expect(popover).toContain('data-error="login"')
    expect(popover).toContain('data-error="read"')
    expect(popover).toContain("The Codex process could not start.")
    expect(popover).toContain("The usage read failed.")
  })

  it("offers sign-out whenever Codex may be signed in", () => {
    for (const status of [
      {
        ...READY,
        state: "signing-in" as const,
        codexAccount: "signed-in" as const,
        pendingLogin: null,
      },
      {
        ...READY,
        state: "loading" as const,
        codexAccount: "unknown" as const,
        codexEmail: null,
        snapshot: null,
      },
      {
        ...READY,
        state: "error" as const,
        codexAccount: "unknown" as const,
        codexEmail: null,
        snapshot: null,
      },
      {
        ...READY,
        state: "codex-not-found" as const,
        codexAccount: "unknown" as const,
        codexEmail: null,
        snapshot: null,
      },
      {
        ...READY,
        state: "codex-unsupported" as const,
        codexAccount: "unknown" as const,
        codexEmail: null,
        snapshot: null,
      },
    ]) {
      expect(renderSettings(status)).toContain("Sign out of Codex")
    }
    expect(
      renderSettings({
        ...READY,
        state: "signed-out",
        codexAccount: "signed-out",
        codexEmail: null,
        snapshot: null,
      }),
    ).not.toContain("Sign out of Codex")
  })

  it("hides sign-out when the last known account was signed out", () => {
    for (const state of ["signing-in", "loading", "codex-not-found", "error"] as const) {
      expect(
        renderSettings({
          ...READY,
          state,
          codexAccount: "signed-out",
          codexEmail: null,
          snapshot: null,
        }),
      ).not.toContain("Sign out of Codex")
    }
  })
})
