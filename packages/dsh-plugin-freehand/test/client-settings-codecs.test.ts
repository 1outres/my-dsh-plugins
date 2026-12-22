import { describe, expect, it } from "vitest"
import { formatDraft, parseDraft, sameDraft } from "../src/client/settings/codecs"
import * as fieldsModule from "../src/client/settings/fields"
import { fieldSpec } from "../src/client/settings/fields"

describe("settings codecs", () => {
  it("formats and parses a whole number within its limits", () => {
    const spec = fieldSpec("bashTimeoutSeconds")
    expect(formatDraft(spec, 120)).toEqual({ kind: "integer", text: "120" })
    expect(parseDraft(spec, { kind: "integer", text: " 90 " })).toEqual({ ok: true, value: 90 })
    expect(parseDraft(spec, { kind: "integer", text: "" })).toEqual({
      ok: false,
      problem: { code: "integer" },
    })
    expect(parseDraft(spec, { kind: "integer", text: "1.5" })).toEqual({
      ok: false,
      problem: { code: "integer" },
    })
    expect(parseDraft(spec, { kind: "integer", text: "0" })).toEqual({
      ok: false,
      problem: { code: "min", limit: 1 },
    })
    expect(parseDraft(spec, { kind: "integer", text: "86401" })).toEqual({
      ok: false,
      problem: { code: "max", limit: 86400 },
    })
  })

  it("formats and parses a switch", () => {
    const spec = fieldSpec("bridge.enabled")
    expect(formatDraft(spec, false)).toEqual({ kind: "switch", on: false })
    expect(parseDraft(spec, { kind: "switch", on: true })).toEqual({ ok: true, value: true })
  })

  it("writes a text list as comma separated names", () => {
    const spec = fieldSpec("bridge.deny")
    expect(formatDraft(spec, ["bash", "pwsh"])).toEqual({ kind: "textList", text: "bash, pwsh" })
    expect(parseDraft(spec, { kind: "textList", text: "bash,\n remote_* , ,pwsh" })).toEqual({
      ok: true,
      value: ["bash", "remote_*", "pwsh"],
    })
    expect(parseDraft(spec, { kind: "textList", text: "  " })).toEqual({ ok: true, value: [] })
  })

  it("reads prices as JSON and checks every price", () => {
    const spec = fieldSpec("prices")
    const table = { "a/b": { input: 1, cacheRead: 0.1, cacheWrite: 1.25, output: 5 } }
    expect(formatDraft(spec, {})).toEqual({ kind: "prices", text: "{}" })
    expect(parseDraft(spec, formatDraft(spec, table))).toEqual({ ok: true, value: table })
    expect(parseDraft(spec, { kind: "prices", text: "{" })).toEqual({
      ok: false,
      problem: { code: "json" },
    })
    expect(parseDraft(spec, { kind: "prices", text: "[]" })).toEqual({
      ok: false,
      problem: { code: "prices" },
    })
    expect(
      parseDraft(spec, {
        kind: "prices",
        text: '{"a/b": {"input": 1, "cacheRead": 1, "output": 1}}',
      }),
    ).toEqual({ ok: false, problem: { code: "prices" } })
    expect(
      parseDraft(spec, {
        kind: "prices",
        text: '{"a/b": {"input": -1, "cacheRead": 1, "cacheWrite": 1, "output": 1}}',
      }),
    ).toEqual({ ok: false, problem: { code: "prices" } })
  })

  it("keeps exact model routes and needs at least one", () => {
    const spec = fieldSpec("models")
    const routes = [{ provider: "lab", model: "lab-opus" }]
    expect(formatDraft(spec, routes)).toEqual({ kind: "modelList", models: routes })
    expect(parseDraft(spec, { kind: "modelList", models: routes })).toEqual({
      ok: true,
      value: routes,
    })
    expect(parseDraft(spec, { kind: "modelList", models: [] })).toEqual({
      ok: false,
      problem: { code: "models" },
    })
  })

  it("needs a preset id", () => {
    const spec = fieldSpec("childPreset")
    expect(formatDraft(spec, "standard")).toEqual({ kind: "preset", id: "standard" })
    expect(parseDraft(spec, { kind: "preset", id: "chat" })).toEqual({ ok: true, value: "chat" })
    expect(parseDraft(spec, { kind: "preset", id: "" })).toEqual({
      ok: false,
      problem: { code: "required" },
    })
  })

  it("refuses a draft of another kind", () => {
    expect(() => parseDraft(fieldSpec("childPreset"), { kind: "switch", on: true })).toThrow()
  })

  it("compares drafts by value", () => {
    expect(
      sameDraft(
        { kind: "modelList", models: [{ provider: "a", model: "b" }] },
        { kind: "modelList", models: [{ provider: "a", model: "b" }] },
      ),
    ).toBe(true)
    expect(sameDraft({ kind: "integer", text: "1" }, { kind: "integer", text: "2" })).toBe(false)
  })
})

describe("settings field units", () => {
  it("gives every number field a short unit", () => {
    const { FIELDS } = fieldsModule
    const units = Object.fromEntries(
      FIELDS.flatMap((spec) => (spec.kind === "integer" ? [[spec.id, spec.unit]] : [])),
    )
    expect(units).toEqual({
      bashTimeoutSeconds: "seconds",
      toolOutputMaxChars: "chars",
      outputReadMaxBytes: "bytes",
      instructionMaxChars: "chars",
      "bridge.maxRequestBytes": "bytes",
      "bridge.maxTextChars": "chars",
      "bridge.maxQueuePerCall": "calls",
      "bridge.maxConnections": "connections",
      "bridge.requestTimeoutMs": "ms",
      "cleanup.outputMaxAgeDays": "days",
      "cleanup.maxOutputBytes": "bytes",
      "cleanup.intervalMinutes": "minutes",
    })
  })
})
