import { LlmError } from "@deepseek-ai/dsh-llm"
import { describe, expect, it, vi } from "vitest"
import { CATALOG_MAX_AGE_MS, MISSING_SIGN_IN_MESSAGE } from "../../src/contract"
import type { CatalogLookup } from "../../src/models/account-models"
import { type CatalogPorts, ModelCatalog } from "../../src/models/catalog"
import type { CatalogSnapshot, StoredModel } from "../../src/models/schema"

const NOW = 1_700_000_000_000

function storedModel(id: string): StoredModel {
  return {
    id,
    name: id,
    contextWindow: 1000,
    input: ["text"],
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
    supportsFastMode: true,
  }
}

function snapshot(ids: string[], updatedAt = NOW): CatalogSnapshot {
  return { models: ids.map(storedModel), hidden: [], updatedAt }
}

function responseFor(ids: string[]) {
  return {
    models: ids.map((id) => ({
      slug: id,
      display_name: id,
      visibility: "list",
      context_window: 1000,
      input_modalities: ["text"],
      supported_reasoning_levels: [{ effort: "low" }],
      default_reasoning_level: "low",
      service_tiers: [{ id: "priority" }],
    })),
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

const noLookup: CatalogLookup = () => undefined

function setup(
  options: {
    initial?: CatalogSnapshot
    now?: number
    accessToken?: () => Promise<string>
    fetchModels?: (token: string, signal?: AbortSignal) => Promise<unknown>
    save?: (snapshot: CatalogSnapshot) => Promise<void>
    clear?: () => Promise<void>
  } = {},
) {
  let now = options.now ?? NOW
  let snapshot = options.initial
  let epoch = 0
  let controller = new AbortController()
  const save = vi.fn(
    options.save ??
      (async (next: CatalogSnapshot) => {
        snapshot = next
      }),
  )
  const clear = vi.fn(
    options.clear ??
      (async () => {
        snapshot = undefined
      }),
  )
  const fetchModels = vi.fn(options.fetchModels ?? (async () => responseFor(["a"])))
  const accessToken = vi.fn(options.accessToken ?? (async () => "token"))
  const onChange = vi.fn()
  const ports: CatalogPorts = {
    now: () => now,
    epoch: () => epoch,
    signal: () => controller.signal,
    load: async () => options.initial,
    save,
    clear,
    fetchModels,
    accessToken,
    onChange,
  }
  const catalog = new ModelCatalog(ports, noLookup)
  return {
    catalog,
    save,
    clear,
    fetchModels,
    accessToken,
    onChange,
    setNow: (value: number) => {
      now = value
    },
    bumpEpoch: () => {
      epoch += 1
      controller.abort()
      controller = new AbortController()
    },
    signal: () => controller.signal,
    snapshot: () => snapshot,
  }
}

describe("model catalog", () => {
  it("loads the persisted catalog at start", async () => {
    const initial = snapshot(["a"])
    const harness = setup({ initial })
    await harness.catalog.start()
    expect(harness.catalog.current()).toEqual(initial)
    expect(harness.catalog.error()).toBeNull()
    expect(harness.fetchModels).not.toHaveBeenCalled()
  })

  it("does not refresh a catalog younger than five minutes", async () => {
    const harness = setup({ initial: snapshot(["a"]), now: NOW + CATALOG_MAX_AGE_MS - 1 })
    await harness.catalog.start()
    await harness.catalog.refreshIfStale()
    expect(harness.fetchModels).not.toHaveBeenCalled()
  })

  it("refreshes a catalog stored before fast mode support without failing start", async () => {
    const oldModel = {
      id: "a",
      name: "a",
      contextWindow: 1000,
      input: ["text"] as ("text" | "image")[],
      reasoning: true,
      thinkingLevelMap: {
        off: null,
        minimal: null,
        low: "low" as const,
        medium: null,
        high: null,
        xhigh: null,
        max: null,
      },
      defaultEffort: "low" as const,
    }
    const initial: CatalogSnapshot = { models: [oldModel], hidden: [], updatedAt: NOW }
    const harness = setup({ initial })
    await harness.catalog.start()
    expect(harness.catalog.current()).toEqual(initial)
    await harness.catalog.refreshIfStale()
    expect(harness.fetchModels).toHaveBeenCalledTimes(1)
  })

  it("refreshes a stale catalog and reports the change", async () => {
    const harness = setup({
      initial: snapshot(["a"]),
      now: NOW + CATALOG_MAX_AGE_MS,
      fetchModels: async () => responseFor(["b"]),
    })
    await harness.catalog.start()
    await harness.catalog.refreshIfStale()
    expect(harness.accessToken).toHaveBeenCalled()
    expect(harness.fetchModels).toHaveBeenCalledWith("token", expect.any(AbortSignal))
    expect(harness.save).toHaveBeenCalledWith({
      models: [storedModel("b")],
      hidden: [],
      updatedAt: NOW + CATALOG_MAX_AGE_MS,
    })
    expect(harness.catalog.current()?.models.map((model) => model.id)).toEqual(["b"])
    expect(harness.catalog.error()).toBeNull()
    expect(harness.onChange).toHaveBeenCalledTimes(1)
  })

  it("refreshes when no catalog was stored", async () => {
    const harness = setup()
    await harness.catalog.start()
    await harness.catalog.refreshIfStale()
    expect(harness.fetchModels).toHaveBeenCalledTimes(1)
    expect(harness.catalog.current()?.models.map((model) => model.id)).toEqual(["a"])
  })

  it("refreshes on a forced refresh even when fresh", async () => {
    const harness = setup({ initial: snapshot(["a"]) })
    await harness.catalog.start()
    await harness.catalog.refresh(true)
    expect(harness.fetchModels).toHaveBeenCalledTimes(1)
  })

  it("shares one refresh between concurrent callers", async () => {
    const gate = deferred<unknown>()
    const fetchModels = vi.fn(async () => gate.promise)
    const harness = setup({ initial: snapshot(["a"]), now: NOW + CATALOG_MAX_AGE_MS, fetchModels })
    await harness.catalog.start()
    const first = harness.catalog.refreshIfStale()
    const second = harness.catalog.refreshIfStale()
    gate.resolve(responseFor(["a"]))
    await Promise.all([first, second])
    expect(fetchModels).toHaveBeenCalledTimes(1)
  })

  it("keeps the last catalog and reports a failed refresh", async () => {
    const initial = snapshot(["a"])
    const harness = setup({
      initial,
      now: NOW + CATALOG_MAX_AGE_MS,
      fetchModels: async () => {
        throw new Error("offline")
      },
    })
    await harness.catalog.start()
    await harness.catalog.refreshIfStale()
    expect(harness.catalog.current()).toEqual(initial)
    expect(harness.catalog.error()).toBe("models-refresh-failed")
    expect(harness.save).not.toHaveBeenCalled()
    expect(harness.onChange).not.toHaveBeenCalled()
  })

  it("treats a missing sign-in as no refresh rather than a models error", async () => {
    const harness = setup({
      accessToken: async () => {
        throw new LlmError(MISSING_SIGN_IN_MESSAGE, "MISSING_CREDENTIAL")
      },
    })
    await harness.catalog.start()
    await harness.catalog.refreshIfStale()
    expect(harness.fetchModels).not.toHaveBeenCalled()
    expect(harness.catalog.error()).toBeNull()
  })

  it("reports other credential failures as a models error", async () => {
    const harness = setup({
      accessToken: async () => {
        throw new LlmError("server down", "SERVER")
      },
    })
    await harness.catalog.start()
    await harness.catalog.refreshIfStale()
    expect(harness.catalog.error()).toBe("models-refresh-failed")
  })

  it("rejects a malformed models response", async () => {
    const initial = snapshot(["a"])
    const harness = setup({
      initial,
      now: NOW + CATALOG_MAX_AGE_MS,
      fetchModels: async () => ({ models: "none" }),
    })
    await harness.catalog.start()
    await harness.catalog.refreshIfStale()
    expect(harness.catalog.current()).toEqual(initial)
    expect(harness.catalog.error()).toBe("models-refresh-failed")
  })

  it("keeps the last catalog when saving fails", async () => {
    const initial = snapshot(["a"])
    const harness = setup({
      initial,
      now: NOW + CATALOG_MAX_AGE_MS,
      fetchModels: async () => responseFor(["b"]),
      save: async () => {
        throw new Error("disk")
      },
    })
    await harness.catalog.start()
    await harness.catalog.refreshIfStale()
    expect(harness.catalog.current()).toEqual(initial)
    expect(harness.catalog.error()).toBe("models-refresh-failed")
  })

  it("does not report a change when the model list is the same", async () => {
    const harness = setup({
      initial: snapshot(["a"]),
      now: NOW + CATALOG_MAX_AGE_MS,
      fetchModels: async () => responseFor(["a"]),
    })
    await harness.catalog.start()
    await harness.catalog.refreshIfStale()
    expect(harness.onChange).not.toHaveBeenCalled()
    expect(harness.catalog.current()?.updatedAt).toBe(NOW + CATALOG_MAX_AGE_MS)
  })

  it("clears the catalog and its error", async () => {
    const harness = setup({
      initial: snapshot(["a"]),
      fetchModels: async () => {
        throw new Error("offline")
      },
    })
    await harness.catalog.start()
    await harness.catalog.refresh(true)
    expect(harness.catalog.error()).toBe("models-refresh-failed")
    harness.onChange.mockClear()
    await harness.catalog.clear()
    expect(harness.catalog.current()).toBeUndefined()
    expect(harness.catalog.error()).toBeNull()
    expect(harness.clear).toHaveBeenCalledTimes(1)
    expect(harness.onChange).toHaveBeenCalledTimes(1)
  })

  it("starts a fresh request after the epoch changes and discards the old result", async () => {
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    let call = 0
    const fetchModels = vi.fn(() => {
      call += 1
      return call === 1 ? first.promise : second.promise
    })
    const harness = setup({ initial: snapshot(["a"]), fetchModels })
    await harness.catalog.start()
    const oldRefresh = harness.catalog.refresh(true)
    await vi.waitFor(() => expect(fetchModels).toHaveBeenCalledTimes(1))
    const oldSignal = harness.fetchModels.mock.calls[0]?.[1] as AbortSignal | undefined
    harness.bumpEpoch()
    expect(oldSignal?.aborted).toBe(true)
    const newRefresh = harness.catalog.refresh(true)
    expect(newRefresh).not.toBe(oldRefresh)
    await vi.waitFor(() => expect(fetchModels).toHaveBeenCalledTimes(2))
    first.resolve(responseFor(["old"]))
    second.resolve(responseFor(["new"]))
    await Promise.all([oldRefresh, newRefresh])
    expect(harness.catalog.current()?.models.map((model) => model.id)).toEqual(["new"])
    expect(harness.save).toHaveBeenCalledTimes(1)
    expect(harness.save).toHaveBeenCalledWith({
      models: [storedModel("new")],
      hidden: [],
      updatedAt: NOW,
    })
    expect(harness.onChange).toHaveBeenCalledTimes(1)
  })

  it("does not let an old refresh set the models error after the epoch changes", async () => {
    const gate = deferred<unknown>()
    const harness = setup({
      initial: snapshot(["a"]),
      fetchModels: async () => gate.promise,
    })
    await harness.catalog.start()
    const refresh = harness.catalog.refresh(true)
    await vi.waitFor(() => expect(harness.fetchModels).toHaveBeenCalled())
    harness.bumpEpoch()
    gate.reject(new Error("offline"))
    await refresh
    expect(harness.catalog.error()).toBeNull()
    expect(harness.catalog.current()?.models.map((model) => model.id)).toEqual(["a"])
    expect(harness.save).not.toHaveBeenCalled()
  })

  it("clears without waiting for an in-flight network request", async () => {
    const gate = deferred<unknown>()
    const fetchModels = vi.fn(async () => gate.promise)
    const harness = setup({ initial: snapshot(["a"]), fetchModels })
    await harness.catalog.start()
    const refresh = harness.catalog.refresh(true)
    await vi.waitFor(() => expect(fetchModels).toHaveBeenCalled())
    harness.bumpEpoch()
    harness.onChange.mockClear()
    await harness.catalog.clear()
    expect(harness.catalog.current()).toBeUndefined()
    expect(harness.catalog.error()).toBeNull()
    expect(harness.clear).toHaveBeenCalledTimes(1)
    expect(harness.onChange).toHaveBeenCalledTimes(1)
    gate.resolve(responseFor(["b"]))
    await refresh
    expect(harness.catalog.current()).toBeUndefined()
    expect(harness.save).not.toHaveBeenCalled()
    expect(harness.onChange).toHaveBeenCalledTimes(1)
  })

  it("clears the error after a later successful refresh", async () => {
    let fail = true
    const harness = setup({
      initial: snapshot(["a"]),
      fetchModels: async () => {
        if (fail) throw new Error("offline")
        return responseFor(["a"])
      },
    })
    await harness.catalog.start()
    await harness.catalog.refresh(true)
    expect(harness.catalog.error()).toBe("models-refresh-failed")
    fail = false
    await harness.catalog.refresh(true)
    expect(harness.catalog.error()).toBeNull()
  })
})
