import { describe, expect, it } from "vitest"
import { createPolicySource, POLICY_CONTRIBUTION } from "../src/client/policy-reader"

const POLICY = {
  models: [{ provider: "claude-subscription", model: "claude-opus-5-5" }],
  presetForOtherModels: "standard",
}

function fakes(result: unknown) {
  const mounted: unknown[] = []
  let unmounted = 0
  let reads = 0
  const remote = {
    $mount: async (contribution: unknown) => {
      mounted.push(contribution)
      return async () => {
        unmounted += 1
      }
    },
  }
  const namespace = {
    read: async () => {
      reads += 1
      return result
    },
  }
  const get = (name: string) => (name === "remote.freehandModelPolicy" ? namespace : undefined)
  return { remote, get, mounted, reads: () => reads, unmounted: () => unmounted }
}

async function settle(): Promise<void> {
  for (let index = 0; index < 5; index += 1) await Promise.resolve()
}

describe("model policy reader", () => {
  it("describes one read method without parameters", () => {
    expect(
      POLICY_CONTRIBUTION.descriptors.map((d) => [d.service, d.method, d.parameters.length]),
    ).toEqual([["freehandModelPolicy", "read", 0]])
  })

  it("reads the policy once it is asked to load", async () => {
    const f = fakes({ ok: true, value: POLICY })
    const source = createPolicySource(f.remote, f.get)
    expect(source.store.getSnapshot()).toEqual({ status: "loading" })
    await source.load()
    expect(source.store.getSnapshot()).toEqual({ status: "ready", policy: POLICY })
    await source.load()
    expect(f.mounted).toEqual([POLICY_CONTRIBUTION])
    expect(f.reads()).toBe(2)
    source.dispose()
    await settle()
    expect(f.unmounted()).toBe(1)
  })

  it("records the host's failure", async () => {
    const f = fakes({ ok: false, error: { code: "x", message: "broken" } })
    const source = createPolicySource(f.remote, f.get)
    await source.load()
    expect(source.store.getSnapshot()).toEqual({ status: "failed", message: "broken" })
  })

  it("records a namespace that never mounted", async () => {
    const f = fakes({ ok: true, value: POLICY })
    const source = createPolicySource(f.remote, () => undefined)
    await source.load()
    expect(source.store.getSnapshot()).toEqual({
      status: "failed",
      message: "freehand: remote.freehandModelPolicy is not mounted",
    })
  })
})
