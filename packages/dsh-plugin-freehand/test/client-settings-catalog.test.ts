import { describe, expect, it } from "vitest"
import {
  addableModels,
  type CatalogProvider,
  createCatalogSource,
  listedModels,
} from "../src/client/settings/catalog"

const PROVIDERS: CatalogProvider[] = [
  {
    id: "lab",
    name: "Lab",
    models: [
      { id: "lab-opus", name: "Opus 5.5" },
      { id: "lab-fable", name: "Fable" },
    ],
  },
  { id: "deepseek", name: "DeepSeek", models: [{ id: "deepseek-flash", name: "Flash" }] },
]

async function settle(): Promise<void> {
  for (let index = 0; index < 5; index += 1) await Promise.resolve()
}

describe("model catalog source", () => {
  it("loads the providers and tells when some failed", async () => {
    const source = createCatalogSource({
      catalog: async () => ({
        ok: true,
        value: { groups: PROVIDERS, failures: [{ id: "x", name: "X", message: "down" }] },
      }),
    })
    expect(source.store.getSnapshot()).toEqual({ status: "loading" })
    await source.load()
    expect(source.store.getSnapshot()).toEqual({
      status: "ready",
      providers: PROVIDERS,
      partial: true,
    })
  })

  it("reports a refused or thrown read", async () => {
    const refused = createCatalogSource({
      catalog: async () => ({ ok: false, error: { message: "no access" } }),
    })
    await refused.load()
    expect(refused.store.getSnapshot()).toEqual({ status: "failed", message: "no access" })
    const thrown = createCatalogSource({
      catalog: async () => {
        throw new Error("offline")
      },
    })
    await thrown.load()
    expect(thrown.store.getSnapshot()).toEqual({ status: "failed", message: "offline" })
  })

  it("keeps only the answer of the latest read", async () => {
    const answers: ((groups: CatalogProvider[]) => void)[] = []
    const source = createCatalogSource({
      catalog: () =>
        new Promise((resolve) =>
          answers.push((groups) => resolve({ ok: true, value: { groups, failures: [] } })),
        ),
    })
    void source.load()
    void source.load()
    answers[1]?.(PROVIDERS)
    await settle()
    answers[0]?.([])
    await settle()
    expect(source.store.getSnapshot()).toEqual({
      status: "ready",
      providers: PROVIDERS,
      partial: false,
    })
  })
})

describe("model choices", () => {
  it("names the listed models in their order and marks models no provider offers", () => {
    expect(
      listedModels(
        [
          { provider: "lab", model: "lab-fable" },
          { provider: "gone", model: "old" },
        ],
        PROVIDERS,
      ),
    ).toEqual([
      {
        key: "lab\u0000lab-fable",
        provider: "lab",
        model: "lab-fable",
        providerName: "Lab",
        modelName: "Fable",
        offered: true,
      },
      {
        key: "gone\u0000old",
        provider: "gone",
        model: "old",
        providerName: "gone",
        modelName: "old",
        offered: false,
      },
    ])
  })

  it("offers the models that are not listed yet, grouped by provider", () => {
    expect(addableModels([{ provider: "lab", model: "lab-opus" }], PROVIDERS)).toEqual([
      {
        provider: "lab",
        providerName: "Lab",
        models: [
          {
            key: "lab\u0000lab-fable",
            provider: "lab",
            model: "lab-fable",
            providerName: "Lab",
            modelName: "Fable",
            offered: true,
          },
        ],
      },
      {
        provider: "deepseek",
        providerName: "DeepSeek",
        models: [
          {
            key: "deepseek\u0000deepseek-flash",
            provider: "deepseek",
            model: "deepseek-flash",
            providerName: "DeepSeek",
            modelName: "Flash",
            offered: true,
          },
        ],
      },
    ])
    expect(
      addableModels(
        [
          { provider: "deepseek", model: "deepseek-flash" },
          { provider: "lab", model: "lab-opus" },
          { provider: "lab", model: "lab-fable" },
        ],
        PROVIDERS,
      ),
    ).toEqual([])
  })
})
