import { PACKAGE_NAME, SERVICE_NAME } from "../contract"
import { FAST_MODE_SERVICE } from "../fast-mode/contract"

const codec = {
  mode: "strict" as const,
  typeSymbol: `${PACKAGE_NAME}/json`,
  create: () => ({ parse: (value: unknown) => value }),
}

function parameter(name: string) {
  return { name, wire: name, source: "json" as const, codec }
}

function descriptor(
  service: string,
  name: string,
  parameters: readonly string[],
  id = `${PACKAGE_NAME}#${name}`,
) {
  return {
    id,
    service,
    namespace: service,
    method: name,
    invocation: { kind: "direct" as const },
    parameters: parameters.map(parameter),
    result: codec,
  }
}

export const CONTRIBUTION = {
  package: PACKAGE_NAME,
  descriptors: [
    descriptor(SERVICE_NAME, "status", []),
    descriptor(SERVICE_NAME, "startSignIn", ["account"]),
    descriptor(SERVICE_NAME, "completeSignIn", ["callbackUrl"]),
    descriptor(SERVICE_NAME, "cancelSignIn", []),
    descriptor(SERVICE_NAME, "signOut", []),
    descriptor(SERVICE_NAME, "refreshModels", []),
    descriptor(
      FAST_MODE_SERVICE,
      "status",
      ["sessionId", "model"],
      `${PACKAGE_NAME}#${FAST_MODE_SERVICE}/status`,
    ),
    descriptor(
      FAST_MODE_SERVICE,
      "setEnabled",
      ["sessionId", "enabled"],
      `${PACKAGE_NAME}#${FAST_MODE_SERVICE}/setEnabled`,
    ),
  ],
}
