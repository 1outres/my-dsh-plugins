import { describe, expect, it } from "vitest"
import { USAGE_CSS } from "../src/client/styles"

describe("stylesheet", () => {
  it("copies the scratch footer row metrics", () => {
    expect(USAGE_CSS).toContain("width:calc(100% + 4px)")
    expect(USAGE_CSS).toContain("height:42px")
    expect(USAGE_CSS).toContain("margin:8px -2px 0")
    expect(USAGE_CSS).toContain("padding:0 10px 0 8px")
    expect(USAGE_CSS).toContain("border-radius:12px")
    expect(USAGE_CSS).toContain("font-size:14px")
    expect(USAGE_CSS).toContain("gap:8px")
  })

  it("takes its own full line in the host footer action row", () => {
    expect(USAGE_CSS).toContain(
      ':has(> [data-slot="sidebar.footer.action"] > [data-slot-item] > .dsh-gu-footer-root){flex-wrap:wrap}',
    )
    expect(USAGE_CSS).toContain(
      ".dsh-gu-footer-root{display:flex;flex-direction:column;flex:1 0 100%;min-width:0}",
    )
  })

  it("centers the rail ring on its own line", () => {
    expect(USAGE_CSS).toContain("align-self:center")
  })

  it("keeps the hover and focus behavior", () => {
    expect(USAGE_CSS).toContain(
      ".dsh-gu-footer:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}",
    )
    expect(USAGE_CSS).toContain(".dsh-gu-footer:focus-visible")
  })

  it("turns the row into a circular rail meter", () => {
    expect(USAGE_CSS).toContain(".dsh-gu-footer[data-rail]{")
    expect(USAGE_CSS).toContain("width:36px")
    expect(USAGE_CSS).toContain("height:36px")
    expect(USAGE_CSS).toContain("border-radius:50%")
    expect(USAGE_CSS).toContain(".dsh-gu-ring")
  })

  it("keeps the popover inside a narrow viewport", () => {
    expect(USAGE_CSS).toContain("width:min(300px,calc(100vw - 16px))")
    expect(USAGE_CSS).toContain(".dsh-gu-popover-body{min-height:0;overflow:auto")
  })

  it("wraps long popover text and shows focus on the settings page", () => {
    expect(USAGE_CSS).toContain(".dsh-gu-warning{")
    expect(USAGE_CSS).toContain("overflow-wrap:anywhere")
    expect(USAGE_CSS).toContain(".dsh-gu-settings :focus-visible")
  })
})
