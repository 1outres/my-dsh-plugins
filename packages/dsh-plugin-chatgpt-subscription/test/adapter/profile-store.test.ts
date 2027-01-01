import { describe, expect, it, vi } from "vitest"
import { ProfileStore } from "../../src/adapter/profile-store"
import { PROVIDER_ID } from "../../src/contract"
import type { CatalogSnapshot, StoredModel } from "../../src/models/schema"

const FIRST: StoredModel = {
  id: "first",
  name: "First",
  contextWindow: 1000,
  input: ["text"],
  reasoning: false,
}

const SECOND: StoredModel = {
  id: "second",
  name: "Second",
  contextWindow: 2000,
  input: ["text", "image"],
  reasoning: true,
  thinkingLevelMap: {
    off: null,
    minimal: null,
    low: "low",
    medium: null,
    high: null,
    xhigh: null,
    max: null,
  },
  defaultEffort: "low",
}

function snapshot(models: StoredModel[], updatedAt = 1): CatalogSnapshot {
  return { models, hidden: [], updatedAt }
}

function modelIds(store: ProfileStore): string[] {
  const profile = store.profiles().get(PROVIDER_ID)
  return profile?.piProvider?.getModels().map((model) => model.id) ?? []
}

describe("profile store", () => {
  it("starts with one empty profile and keeps the same map", () => {
    const onChange = vi.fn()
    const store = new ProfileStore(undefined, onChange)
    expect(store.profiles().size).toBe(1)
    expect(modelIds(store)).toEqual([])
    expect(store.profiles()).toBe(store.profiles())
    expect(onChange).not.toHaveBeenCalled()
  })

  it("rebuilds the map and reports a changed catalog", () => {
    const onChange = vi.fn()
    const store = new ProfileStore(snapshot([FIRST]), onChange)
    const first = store.profiles()
    expect(modelIds(store)).toEqual(["first"])
    store.update(snapshot([SECOND], 2))
    expect(store.profiles()).not.toBe(first)
    expect(modelIds(store)).toEqual(["second"])
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it("keeps the same map when only the timestamp changes", () => {
    const onChange = vi.fn()
    const store = new ProfileStore(snapshot([FIRST], 1), onChange)
    const first = store.profiles()
    store.update(snapshot([FIRST], 2))
    expect(store.profiles()).toBe(first)
    expect(onChange).not.toHaveBeenCalled()
  })

  it("rebuilds when hidden models change", () => {
    const onChange = vi.fn()
    const store = new ProfileStore(snapshot([FIRST]), onChange)
    const first = store.profiles()
    store.update({
      models: [FIRST],
      hidden: [{ id: "old", name: "Old", reason: "unknown-context-window" }],
      updatedAt: 2,
    })
    expect(store.profiles()).not.toBe(first)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it("rebuilds when the catalog is cleared", () => {
    const onChange = vi.fn()
    const store = new ProfileStore(snapshot([FIRST]), onChange)
    const first = store.profiles()
    store.update(undefined)
    expect(store.profiles()).not.toBe(first)
    expect(modelIds(store)).toEqual([])
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})
