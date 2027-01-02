import { describe, expect, it, vi } from "vitest"
import { FAST_MODE_REGISTRY_SERVICE } from "../../src/client/fast-mode-registry"
import { apply, CONTRIBUTION, inject } from "../../src/client/index"

interface Descriptor {
  id: string
  service: string
  namespace: string
  method: string
  invocation: { kind: string }
  parameters: readonly { name: string; wire: string; source: string; codec: unknown }[]
  result: unknown
}

function descriptors(): readonly Descriptor[] {
  return CONTRIBUTION.descriptors as unknown as readonly Descriptor[]
}

function client(
  mount: (contribution: unknown) => Promise<() => Promise<void>>,
  initial: Record<string, unknown> = {},
) {
  const services = new Map(Object.entries(initial))
  const pending: {
    deps: string[]
    callback: (scope: {
      get(name: string): unknown
      effect(effect: () => (() => void) | undefined): void
    }) => void
    started: boolean
  }[] = []
  const scopeEffects: (() => void)[] = []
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
  const ctx = {
    remote: { $mount: vi.fn(mount) },
    get: (name: string) => services.get(name),
    effect: (run: () => (() => void) | undefined) => {
      run()
    },
    inject: (
      deps: string[],
      callback: (scope: {
        get(name: string): unknown
        effect(effect: () => (() => void) | undefined): void
      }) => void,
    ) => {
      pending.push({ deps, callback, started: false })
      start()
    },
  }
  return {
    ctx,
    services,
    pending,
    scopeEffects,
    provide(name: string, value: unknown) {
      services.set(name, value)
      start()
    },
    disposeScopes() {
      for (const dispose of scopeEffects.splice(0).reverse()) dispose()
    },
  }
}

describe("the fast mode client half", () => {
  it("needs the remote service", () => {
    expect(inject).toEqual(["remote"])
  })

  it("mounts one contribution for the claude-subscription package", async () => {
    const mount = vi.fn<(contribution: unknown) => Promise<() => Promise<void>>>(
      async () => async () => {},
    )
    await apply(client(mount).ctx)
    expect(mount).toHaveBeenCalledTimes(1)
    expect(mount.mock.calls[0]?.[0]).toBe(CONTRIBUTION)
    expect(CONTRIBUTION.package).toBe("@loutres/dsh-plugin-claude-subscription")
  })

  it("publishes status and setEnabled under the fast mode namespace", () => {
    expect(
      descriptors().map(({ id, service, namespace, method }) => ({
        id,
        service,
        namespace,
        method,
      })),
    ).toEqual([
      {
        id: "@loutres/dsh-plugin-claude-subscription#status",
        service: "claudeSubscriptionFastMode",
        namespace: "claudeSubscriptionFastMode",
        method: "status",
      },
      {
        id: "@loutres/dsh-plugin-claude-subscription#setEnabled",
        service: "claudeSubscriptionFastMode",
        namespace: "claudeSubscriptionFastMode",
        method: "setEnabled",
      },
    ])
  })

  it("declares the wire parameters of each method", () => {
    expect(descriptors().map((descriptor) => descriptor.parameters)).toEqual([
      [
        { name: "sessionId", wire: "sessionId", source: "json", codec: expect.anything() },
        { name: "model", wire: "model", source: "json", codec: expect.anything() },
      ],
      [
        { name: "sessionId", wire: "sessionId", source: "json", codec: expect.anything() },
        { name: "enabled", wire: "enabled", source: "json", codec: expect.anything() },
      ],
    ])
  })

  it("uses a direct call and an unknown-preserving codec", () => {
    for (const descriptor of descriptors()) {
      expect(descriptor.invocation).toEqual({ kind: "direct" })
      expect(descriptor.result).toMatchObject({ mode: "strict" })
      for (const parameter of descriptor.parameters) {
        expect(parameter.codec).toMatchObject({ mode: "strict" })
      }
    }
  })

  it("waits for the mount and finishes without a teardown of its own", async () => {
    const dispose = vi.fn(async () => {})
    const tests = client(async () => dispose)
    await expect(apply(tests.ctx)).resolves.toBeUndefined()
    expect(dispose).not.toHaveBeenCalled()
  })

  it("passes a mount failure on", async () => {
    const failure = new Error("the Host half is missing")
    await expect(apply(client(async () => Promise.reject(failure)).ctx)).rejects.toBe(failure)
  })

  it("registers its fast mode remote with the model-picker registry", async () => {
    const face = {
      status: vi.fn(async () => ({ ok: true, value: { supported: true, enabled: false } })),
      setEnabled: vi.fn(async (_sessionId: string, enabled: boolean) => ({
        ok: true,
        value: enabled,
      })),
    }
    const unregister = vi.fn()
    const registry = { register: vi.fn(() => unregister) }
    const harness = client(async () => async () => {}, {
      "remote:claudeSubscriptionFastMode": face,
      [FAST_MODE_REGISTRY_SERVICE]: registry,
    })
    await apply(harness.ctx)
    expect(registry.register).toHaveBeenCalledWith({
      provider: "claude-subscription",
      remote: face,
    })
    harness.disposeScopes()
    expect(unregister).toHaveBeenCalled()
  })

  it("waits for the model-picker registry and works without it", async () => {
    const face = {
      status: vi.fn(async () => ({ ok: true, value: { supported: true, enabled: false } })),
      setEnabled: vi.fn(async (_sessionId: string, enabled: boolean) => ({
        ok: true,
        value: enabled,
      })),
    }
    const unregister = vi.fn()
    const registry = { register: vi.fn(() => unregister) }
    const harness = client(async () => async () => {}, {
      "remote:claudeSubscriptionFastMode": face,
    })
    await apply(harness.ctx)
    expect(registry.register).not.toHaveBeenCalled()
    harness.provide(FAST_MODE_REGISTRY_SERVICE, registry)
    expect(registry.register).toHaveBeenCalledWith({
      provider: "claude-subscription",
      remote: face,
    })
    harness.disposeScopes()
    expect(unregister).toHaveBeenCalled()
  })
})
