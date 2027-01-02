import { describe, expect, it } from "vitest"
import {
  type CatalogEntry,
  type CatalogLookup,
  mapAccountModels,
  openAiCatalogLookup,
} from "../../src/models/account-models"

function lookupOf(entries: Record<string, CatalogEntry>): CatalogLookup {
  return (id) => entries[id]
}

function accountModel(overrides: Record<string, unknown> = {}) {
  return {
    slug: "gpt-6.3-astra",
    display_name: "GPT-6.3-Astra",
    description: "Capable model.",
    visibility: "list",
    context_window: 272_000,
    input_modalities: ["text", "image", "audio"],
    supported_reasoning_levels: [
      { effort: "low" },
      { effort: "medium" },
      { effort: "high" },
      { effort: "xhigh" },
      { effort: "max" },
      { effort: "ultra" },
      { effort: "persistent" },
    ],
    default_reasoning_level: "medium",
    ...overrides,
  }
}

describe("mapAccountModels", () => {
  it("keeps listed models in server order with their display names", () => {
    const mapped = mapAccountModels(
      {
        models: [
          accountModel({ slug: "first", display_name: "First" }),
          accountModel({ slug: "hidden", visibility: "hide" }),
          accountModel({ slug: "second", display_name: "Second" }),
        ],
      },
      lookupOf({}),
    )
    expect(mapped.models.map((model) => [model.id, model.name])).toEqual([
      ["first", "First"],
      ["second", "Second"],
    ])
    expect(mapped.hidden).toEqual([])
  })

  it("keeps only text and image inputs", () => {
    const mapped = mapAccountModels({ models: [accountModel()] }, lookupOf({}))
    expect(mapped.models[0]?.input).toEqual(["text", "image"])
    const missing = mapAccountModels(
      { models: [accountModel({ input_modalities: undefined })] },
      lookupOf({}),
    )
    expect(missing.models[0]?.input).toEqual(["text"])
  })

  it("keeps only reasoning efforts pi-ai knows and reports the offered default", () => {
    const mapped = mapAccountModels({ models: [accountModel()] }, lookupOf({}))
    expect(mapped.models[0]?.reasoning).toBe(true)
    expect(mapped.models[0]?.thinkingLevelMap).toEqual({
      off: null,
      minimal: null,
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
      max: "max",
    })
    expect(mapped.models[0]?.defaultEffort).toBe("medium")
  })

  it("omits a default effort that is not offered", () => {
    const mapped = mapAccountModels(
      { models: [accountModel({ default_reasoning_level: "ultra" })] },
      lookupOf({}),
    )
    expect(mapped.models[0]?.defaultEffort).toBeUndefined()
    const unknown = mapAccountModels(
      { models: [accountModel({ default_reasoning_level: "none" })] },
      lookupOf({}),
    )
    expect(unknown.models[0]?.defaultEffort).toBeUndefined()
  })

  it("offers a model with an explicit empty reasoning list as non-reasoning", () => {
    const mapped = mapAccountModels(
      {
        models: [
          accountModel({
            supported_reasoning_levels: [],
            default_reasoning_level: "medium",
          }),
        ],
      },
      lookupOf({}),
    )
    expect(mapped.models).toHaveLength(1)
    expect(mapped.models[0]?.reasoning).toBe(false)
    expect(mapped.models[0]?.thinkingLevelMap).toBeUndefined()
    expect(mapped.models[0]?.defaultEffort).toBeUndefined()
    expect(mapped.hidden).toEqual([])
  })

  it("falls back to the installed openai catalog for the context window", () => {
    const mapped = mapAccountModels(
      { models: [accountModel({ context_window: undefined })] },
      lookupOf({
        "gpt-6.3-astra": {
          id: "gpt-6.3-astra",
          contextWindow: 111_000,
          reasoning: true,
        },
      }),
    )
    expect(mapped.models[0]?.contextWindow).toBe(111_000)
  })

  it("hides a model whose context window is unknown", () => {
    const mapped = mapAccountModels(
      { models: [accountModel({ context_window: undefined })] },
      lookupOf({}),
    )
    expect(mapped.models).toEqual([])
    expect(mapped.hidden).toEqual([
      { id: "gpt-6.3-astra", name: "GPT-6.3-Astra", reason: "unknown-context-window" },
    ])
  })

  it("falls back to the installed openai catalog for reasoning levels", () => {
    const mapped = mapAccountModels(
      {
        models: [
          accountModel({
            supported_reasoning_levels: undefined,
            default_reasoning_level: "high",
          }),
        ],
      },
      lookupOf({
        "gpt-6.3-astra": {
          id: "gpt-6.3-astra",
          contextWindow: 272_000,
          reasoning: true,
          thinkingLevelMap: { off: null, low: "low", high: "high" },
        },
      }),
    )
    expect(mapped.models[0]?.thinkingLevelMap).toEqual({
      off: null,
      minimal: "minimal",
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: null,
      max: null,
    })
    expect(mapped.models[0]?.defaultEffort).toBe("high")
  })

  it("keeps a non-reasoning catalog model without reasoning metadata", () => {
    const mapped = mapAccountModels(
      {
        models: [
          accountModel({
            supported_reasoning_levels: undefined,
            default_reasoning_level: "medium",
          }),
        ],
      },
      lookupOf({
        "gpt-6.3-astra": { id: "gpt-6.3-astra", contextWindow: 128_000, reasoning: false },
      }),
    )
    expect(mapped.models[0]?.reasoning).toBe(false)
    expect(mapped.models[0]?.thinkingLevelMap).toBeUndefined()
    expect(mapped.models[0]?.defaultEffort).toBeUndefined()
  })

  it("records whether the account offers the priority service tier", () => {
    const priority = mapAccountModels(
      {
        models: [
          accountModel({
            service_tiers: [{ id: "priority", name: "Priority", description: "Faster responses." }],
          }),
        ],
      },
      lookupOf({}),
    )
    expect(priority.models[0]?.supportsFastMode).toBe(true)
    const other = mapAccountModels(
      { models: [accountModel({ service_tiers: [{ id: "ultrafast" }] })] },
      lookupOf({}),
    )
    expect(other.models[0]?.supportsFastMode).toBe(false)
    const absent = mapAccountModels({ models: [accountModel()] }, lookupOf({}))
    expect(absent.models[0]?.supportsFastMode).toBe(false)
  })

  it("rejects malformed service tiers", () => {
    expect(() =>
      mapAccountModels(
        { models: [accountModel({ service_tiers: [{ name: "No id" }] })] },
        lookupOf({}),
      ),
    ).toThrow()
  })

  it("hides a model whose reasoning levels are unknown", () => {
    const mapped = mapAccountModels(
      { models: [accountModel({ supported_reasoning_levels: undefined })] },
      lookupOf({}),
    )
    expect(mapped.models).toEqual([])
    expect(mapped.hidden).toEqual([
      { id: "gpt-6.3-astra", name: "GPT-6.3-Astra", reason: "unknown-reasoning-levels" },
    ])
    const onlyUnknown = mapAccountModels(
      {
        models: [
          accountModel({
            supported_reasoning_levels: [{ effort: "ultra" }, { effort: "persistent" }],
          }),
        ],
      },
      lookupOf({}),
    )
    expect(onlyUnknown.hidden[0]?.reason).toBe("unknown-reasoning-levels")
  })

  it("reports the context window reason first when both are missing", () => {
    const mapped = mapAccountModels(
      {
        models: [
          accountModel({ context_window: undefined, supported_reasoning_levels: undefined }),
        ],
      },
      lookupOf({}),
    )
    expect(mapped.hidden[0]?.reason).toBe("unknown-context-window")
  })

  it("rejects a malformed models response", () => {
    expect(() => mapAccountModels({ models: "none" }, lookupOf({}))).toThrow()
    expect(() =>
      mapAccountModels({ models: [{ display_name: "No slug" }] }, lookupOf({})),
    ).toThrow()
    expect(() => mapAccountModels({}, lookupOf({}))).toThrow()
  })

  it("reads the real installed openai catalog", () => {
    const lookup = openAiCatalogLookup()
    expect(lookup("gpt-6.3-astra")).toMatchObject({ id: "gpt-6.3-astra", reasoning: true })
    expect(lookup("not-a-real-model")).toBeUndefined()
  })
})
