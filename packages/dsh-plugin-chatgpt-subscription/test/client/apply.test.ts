import { describe, expect, it, vi } from "vitest"
import { NAMESPACE, SECTION_ORDER } from "../../src/client/config"
import { CONTRIBUTION } from "../../src/client/contribution"
import { FAST_MODE_REGISTRY_SERVICE } from "../../src/client/fast-mode-registry"
import { en, ja, zh } from "../../src/client/i18n"
import { apply, inject } from "../../src/client/index"
import type { SubscriptionStatus } from "../../src/contract"

const STATUS: SubscriptionStatus = {
  state: "signed-out",
  email: null,
  pending: null,
  completing: false,
  hasSavedAccount: false,
  models: [],
  hiddenModels: [],
  modelsError: null,
  lastError: null,
  notice: null,
}

function ok(value: SubscriptionStatus) {
  return { ok: true as const, value }
}

function remote() {
  return {
    status: vi.fn(async () => ok(STATUS)),
    startSignIn: vi.fn(async () => ok(STATUS)),
    completeSignIn: vi.fn(async () => ok(STATUS)),
    cancelSignIn: vi.fn(async () => ok(STATUS)),
    signOut: vi.fn(async () => ok(STATUS)),
    refreshModels: vi.fn(async () => ok(STATUS)),
  }
}

function setup(
  options: {
    mount?: () => Promise<() => Promise<void>>
    remoteValue?: unknown
    services?: Record<string, unknown>
  } = {},
) {
  const effects: (() => void)[] = []
  const scopeEffects: (() => void)[] = []
  const registered: { options: Record<string, unknown>; component: unknown }[] = []
  const services = new Map(Object.entries(options.services ?? {}))
  const pending: { deps: string[]; callback: (scope: unknown) => void; started: boolean }[] = []
  const start = () => {
    for (const entry of pending) {
      if (entry.started) continue
      if (!entry.deps.every((dep) => services.has(dep))) continue
      entry.started = true
      const scope = {
        get: (name: string) => services.get(name),
        effect: (run: () => (() => void) | undefined) => {
          const dispose = run()
          if (typeof dispose === "function") scopeEffects.push(dispose)
        },
      }
      entry.callback(scope)
    }
  }
  const mount = vi.fn(options.mount ?? (async () => async () => {}))
  const remoteValue = "remoteValue" in options ? options.remoteValue : remote()
  const t = vi.fn((key: string) => key)
  const effect = vi.fn((run: () => (() => void) | undefined) => {
    const dispose = run()
    if (typeof dispose === "function") effects.push(dispose)
  })
  const ctx = {
    effect,
    get: vi.fn((name: string) =>
      name === "remote:chatgptSubscription" ? remoteValue : services.get(name),
    ),
    inject: vi.fn((deps: string[], callback: (scope: unknown) => void) => {
      pending.push({ deps, callback, started: false })
      start()
    }),
    slots: {
      inject: vi.fn((_key: string, register: () => () => void) => register()),
      register: vi.fn((slotOptions: Record<string, unknown>, component: unknown) => {
        registered.push({ options: slotOptions, component })
        return () => {}
      }),
    },
    locale: {
      register: vi.fn(() => () => {}),
      bind: vi.fn(() => t),
    },
    remote: { $mount: mount },
  }
  return {
    ctx,
    effects,
    scopeEffects,
    registered,
    mount,
    remote: remoteValue,
    t,
    provide(name: string, value: unknown) {
      services.set(name, value)
      start()
    },
    disposeScopes() {
      for (const dispose of scopeEffects.splice(0).reverse()) dispose()
    },
  }
}

describe("the ChatGPT subscription client half", () => {
  it("needs slots, locale and the remote service", () => {
    expect(inject).toEqual(["slots", "locale", "remote"])
  })

  it("mounts the contribution, registers dictionaries and the settings section", async () => {
    const harness = setup()
    await apply(harness.ctx as never)
    expect(harness.mount).toHaveBeenCalledWith(CONTRIBUTION)
    expect(harness.mount).toHaveBeenCalledTimes(1)
    expect(harness.ctx.locale.register).toHaveBeenCalledWith(NAMESPACE, { en, ja, zh })
    expect(harness.registered).toHaveLength(1)
    const registration = harness.registered[0]
    expect(registration?.options).toMatchObject({
      name: "settings.section",
      id: NAMESPACE,
      order: SECTION_ORDER,
      locale: NAMESPACE,
    })
    const label = registration?.options.label
    expect(typeof label).toBe("function")
    expect((label as () => string)()).toBe("nav")
    expect(typeof registration?.component).toBe("function")
    const remoteMock = harness.remote as ReturnType<typeof remote>
    await vi.waitFor(() => expect(remoteMock.status).toHaveBeenCalled())
  })

  it("passes a mount failure on", async () => {
    const failure = new Error("the Host half is missing")
    const harness = setup({ mount: async () => Promise.reject(failure) })
    await expect(apply(harness.ctx as never)).rejects.toBe(failure)
  })

  it("fails when the remote namespace is missing", async () => {
    const harness = setup({ remoteValue: undefined })
    await expect(apply(harness.ctx as never)).rejects.toThrow(/not mounted/u)
  })

  it("disposes the controller with the plugin", async () => {
    const harness = setup()
    await apply(harness.ctx as never)
    const remoteMock = harness.remote as ReturnType<typeof remote>
    await vi.waitFor(() => expect(remoteMock.status).toHaveBeenCalled())
    for (const dispose of harness.effects) dispose()
    expect(harness.ctx.effect).toHaveBeenCalled()
  })

  it("registers its fast mode remote with the model-picker registry", async () => {
    const fastRemote = {
      status: vi.fn(async () => ({ ok: true, value: { supported: true, enabled: false } })),
      setEnabled: vi.fn(async (_sessionId: string, enabled: boolean) => ({
        ok: true,
        value: enabled,
      })),
    }
    const unregister = vi.fn()
    const registry = { register: vi.fn(() => unregister) }
    const harness = setup({
      services: {
        "remote:chatgptSubscriptionFastMode": fastRemote,
        [FAST_MODE_REGISTRY_SERVICE]: registry,
      },
    })
    await apply(harness.ctx as never)
    expect(registry.register).toHaveBeenCalledWith({
      provider: "chatgpt-subscription",
      remote: fastRemote,
    })
    harness.disposeScopes()
    expect(unregister).toHaveBeenCalled()
  })

  it("waits for the model-picker registry and works without it", async () => {
    const fastRemote = {
      status: vi.fn(async () => ({ ok: true, value: { supported: true, enabled: false } })),
      setEnabled: vi.fn(async (_sessionId: string, enabled: boolean) => ({
        ok: true,
        value: enabled,
      })),
    }
    const unregister = vi.fn()
    const registry = { register: vi.fn(() => unregister) }
    const harness = setup({
      services: { "remote:chatgptSubscriptionFastMode": fastRemote },
    })
    await apply(harness.ctx as never)
    expect(registry.register).not.toHaveBeenCalled()
    harness.provide(FAST_MODE_REGISTRY_SERVICE, registry)
    expect(registry.register).toHaveBeenCalledWith({
      provider: "chatgpt-subscription",
      remote: fastRemote,
    })
    harness.disposeScopes()
    expect(unregister).toHaveBeenCalled()
  })
})
