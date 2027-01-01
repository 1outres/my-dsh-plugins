import { describe, expect, it, vi } from "vitest"
import { NAMESPACE, SECTION_ORDER } from "../../src/client/config"
import { CONTRIBUTION } from "../../src/client/contribution"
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
  options: { mount?: () => Promise<() => Promise<void>>; remoteValue?: unknown } = {},
) {
  const effects: (() => void)[] = []
  const registered: { options: Record<string, unknown>; component: unknown }[] = []
  const mount = vi.fn(options.mount ?? (async () => async () => {}))
  const remoteValue = "remoteValue" in options ? options.remoteValue : remote()
  const t = vi.fn((key: string) => key)
  const effect = vi.fn((run: () => (() => void) | undefined) => {
    const dispose = run()
    if (typeof dispose === "function") effects.push(dispose)
  })
  const ctx = {
    effect,
    get: vi.fn((name: string) => (name === "remote:chatgptSubscription" ? remoteValue : undefined)),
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
  return { ctx, effects, registered, mount, remote: remoteValue, t }
}

describe("the ChatGPT subscription client half", () => {
  it("needs slots, locale and the remote service", () => {
    expect(inject).toEqual(["slots", "locale", "remote"])
  })

  it("mounts the contribution, registers dictionaries and the settings section", async () => {
    const harness = setup()
    await apply(harness.ctx as never)
    expect(harness.mount).toHaveBeenCalledWith(CONTRIBUTION)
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
})
