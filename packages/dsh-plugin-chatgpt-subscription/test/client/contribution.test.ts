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

describe("the ChatGPT subscription client contribution", () => {
  it("mounts one contribution for the package", () => {
    expect(CONTRIBUTION.package).toBe(PACKAGE_NAME)
  })

  it("publishes the status, sign-in and model methods", () => {
    expect(
      descriptors().map(({ id, service, namespace, method }) => ({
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
      descriptors().map((descriptor) =>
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
})
