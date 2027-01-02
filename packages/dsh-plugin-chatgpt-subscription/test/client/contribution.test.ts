import { describe, expect, it } from "vitest"
import { CONTRIBUTION } from "../../src/client/contribution"
import { PACKAGE_NAME, SERVICE_NAME } from "../../src/contract"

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

function descriptorsFor(service: string): readonly Descriptor[] {
  return descriptors().filter((descriptor) => descriptor.service === service)
}

describe("the ChatGPT subscription client contribution", () => {
  it("mounts one contribution for the package", () => {
    expect(CONTRIBUTION.package).toBe(PACKAGE_NAME)
  })

  it("publishes the status, sign-in and model methods", () => {
    expect(
      descriptorsFor(SERVICE_NAME).map(({ id, service, namespace, method }) => ({
        id,
        service,
        namespace,
        method,
      })),
    ).toEqual(
      ["status", "startSignIn", "completeSignIn", "cancelSignIn", "signOut", "refreshModels"].map(
        (method) => ({
          id: `${PACKAGE_NAME}#${method}`,
          service: SERVICE_NAME,
          namespace: SERVICE_NAME,
          method,
        }),
      ),
    )
  })

  it("declares the wire parameters of each method", () => {
    expect(
      descriptorsFor(SERVICE_NAME).map((descriptor) =>
        descriptor.parameters.map(({ name, wire, source }) => ({ name, wire, source })),
      ),
    ).toEqual([
      [],
      [{ name: "account", wire: "account", source: "json" }],
      [{ name: "callbackUrl", wire: "callbackUrl", source: "json" }],
      [],
      [],
      [],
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

  it("keeps every invocation id and endpoint unique", () => {
    expect(new Set(descriptors().map((descriptor) => descriptor.id)).size).toBe(
      descriptors().length,
    )
    expect(
      new Set(descriptors().map((descriptor) => `${descriptor.namespace}/${descriptor.method}`))
        .size,
    ).toBe(descriptors().length)
  })
})

describe("the ChatGPT subscription fast mode client contribution", () => {
  it("publishes status and setEnabled under the fast mode namespace", () => {
    const fastModeDescriptors = descriptorsFor("chatgptSubscriptionFastMode")
    expect(
      fastModeDescriptors.map(({ id, service, namespace, method }) => ({
        id,
        service,
        namespace,
        method,
      })),
    ).toEqual([
      {
        id: `${PACKAGE_NAME}#chatgptSubscriptionFastMode/status`,
        service: "chatgptSubscriptionFastMode",
        namespace: "chatgptSubscriptionFastMode",
        method: "status",
      },
      {
        id: `${PACKAGE_NAME}#chatgptSubscriptionFastMode/setEnabled`,
        service: "chatgptSubscriptionFastMode",
        namespace: "chatgptSubscriptionFastMode",
        method: "setEnabled",
      },
    ])
  })

  it("declares the fast mode wire parameters", () => {
    const fastModeDescriptors = descriptorsFor("chatgptSubscriptionFastMode")
    expect(
      fastModeDescriptors.map((descriptor) =>
        descriptor.parameters.map(({ name, wire, source }) => ({ name, wire, source })),
      ),
    ).toEqual([
      [
        { name: "sessionId", wire: "sessionId", source: "json" },
        { name: "model", wire: "model", source: "json" },
      ],
      [
        { name: "sessionId", wire: "sessionId", source: "json" },
        { name: "enabled", wire: "enabled", source: "json" },
      ],
    ])
  })
})
