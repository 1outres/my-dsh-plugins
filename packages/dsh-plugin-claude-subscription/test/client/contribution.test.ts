import { describe, expect, it, vi } from "vitest"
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

function client(mount: (contribution: unknown) => Promise<() => Promise<void>>) {
  return { remote: { $mount: vi.fn(mount) } }
}

describe("the fast mode client half", () => {
  it("needs the remote service", () => {
    expect(inject).toEqual(["remote"])
  })

  it("mounts one contribution for the claude-subscription package", async () => {
    const mount = vi.fn<(contribution: unknown) => Promise<() => Promise<void>>>(
      async () => async () => {},
    )
    await apply(client(mount))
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
    await expect(apply(tests)).resolves.toBeUndefined()
    expect(dispose).not.toHaveBeenCalled()
  })

  it("passes a mount failure on", async () => {
    const failure = new Error("the Host half is missing")
    await expect(apply(client(async () => Promise.reject(failure)))).rejects.toBe(failure)
  })
})
