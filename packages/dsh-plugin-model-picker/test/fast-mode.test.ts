import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { FastModeRow, type FastModeRowProps } from "../src/client/FastModeRow"
import {
  type FastModeRemote,
  type FastModeStatus,
  isFastModeRemote,
  loadFastModeStatus,
  settleFastModeToggle,
} from "../src/client/fast-mode"

const enabled: FastModeStatus = { supported: true, enabled: false }

function remote(): FastModeRemote {
  return {
    status: async () => ({ ok: true, value: { supported: true, enabled: false } }),
    setEnabled: async (_sessionId, next) => ({ ok: true, value: next }),
  }
}

describe("isFastModeRemote", () => {
  it("accepts the mounted face and rejects anything else", () => {
    expect(isFastModeRemote(remote())).toBe(true)
    expect(isFastModeRemote(undefined)).toBe(false)
    expect(isFastModeRemote(null)).toBe(false)
    expect(isFastModeRemote({})).toBe(false)
    expect(isFastModeRemote({ status: async () => ({ ok: true, value: enabled }) })).toBe(false)
  })
})

describe("loadFastModeStatus", () => {
  it("passes the status on", async () => {
    await expect(
      loadFastModeStatus(Promise.resolve({ ok: true, value: { supported: true, enabled: true } })),
    ).resolves.toEqual({ supported: true, enabled: true })
  })

  it("hides the row when the Host reports an error", async () => {
    await expect(
      loadFastModeStatus(Promise.resolve({ ok: false, error: { code: "x", message: "boom" } })),
    ).resolves.toBeNull()
  })

  it("hides the row when the request itself fails", async () => {
    await expect(loadFastModeStatus(Promise.reject(new Error("offline")))).resolves.toBeNull()
  })
})

describe("settleFastModeToggle", () => {
  it("reports the saved value", async () => {
    await expect(settleFastModeToggle(Promise.resolve({ ok: true, value: true }))).resolves.toEqual(
      {
        kind: "saved",
        enabled: true,
      },
    )
  })

  it("reports the Host's failure message", async () => {
    await expect(
      settleFastModeToggle(Promise.resolve({ ok: false, error: { code: "x", message: "boom" } })),
    ).resolves.toEqual({ kind: "failed", message: "boom" })
  })

  it("reports a transport failure", async () => {
    await expect(settleFastModeToggle(Promise.reject(new Error("offline")))).resolves.toEqual({
      kind: "failed",
      message: "offline",
    })
    await expect(settleFastModeToggle(Promise.reject("gone"))).resolves.toEqual({
      kind: "failed",
      message: "gone",
    })
  })
})

function renderRow(overrides: Partial<FastModeRowProps> = {}): string {
  const props: FastModeRowProps = {
    status: enabled,
    pending: false,
    locked: false,
    onToggle: () => {},
    t: (key) => key,
    ...overrides,
  }
  return renderToStaticMarkup(createElement(FastModeRow, props))
}

describe("fast mode row", () => {
  it("stays hidden for a model without Fast mode", () => {
    expect(renderRow({ status: { supported: false, enabled: false } })).toBe("")
  })

  it("shows the saved selection as a switch", () => {
    expect(renderRow()).toContain('role="switch" aria-checked="false"')
    const on = renderRow({ status: { supported: true, enabled: true } })
    expect(on).toContain('aria-checked="true"')
    expect(on).toContain("dsh-mp-switch-on")
    expect(on).toContain("fast.label")
    expect(on).toContain("fast.description")
  })

  it("shows the warning and links it to the switch", () => {
    const html = renderRow()
    expect(html).toContain('title="fast.description fast.saved"')
    const description =
      /<span id="([^"]+)"[^>]*class="dsh-mp-switch-row-description"[^>]*>fast\.description<\/span>/u.exec(
        html,
      )
    expect(description?.[1]).toBeDefined()
    const button = /<button[^>]*aria-describedby="([^"]+)"[^>]*>/u.exec(html)
    expect(button?.[1]).toBe(description?.[1])
  })

  it("marks the switch aria-disabled without disabling it while locked or saving", () => {
    expect(renderRow()).not.toMatch(/role="switch"[^>]*aria-disabled="true"/u)
    for (const props of [{ locked: true }, { pending: true }]) {
      const html = renderRow(props)
      expect(html).toMatch(/role="switch"[^>]*aria-disabled="true"/u)
      expect(html).not.toContain('disabled=""')
    }
  })

  it("shows a spinner while a change is saved", () => {
    expect(renderRow()).not.toContain("dsh-mp-spinner")
    expect(renderRow({ pending: true })).toContain("dsh-mp-spinner")
  })
})
