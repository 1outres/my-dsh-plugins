import { PACKAGE_NAME, SERVICE_NAME } from "../contract"

const codec = {
  mode: "strict" as const,
  typeSymbol: `${PACKAGE_NAME}/json`,
  create: () => ({ parse: (value: unknown) => value }),
}

function parameter(name: string) {
  return { name, wire: name, source: "json" as const, codec }
}

function descriptor(name: string, parameters: readonly string[]) {
  return {
    id: `${PACKAGE_NAME}#${name}`,
    service: SERVICE_NAME,
    namespace: SERVICE_NAME,
    method: name,
    invocation: { kind: "direct" as const },
    parameters: parameters.map(parameter),
    result: codec,
  }
}

export const CONTRIBUTION = {
  package: PACKAGE_NAME,
  descriptors: [
    descriptor("status", []),
    descriptor("startSignIn", ["account"]),
    descriptor("completeSignIn", ["callbackUrl"]),
    descriptor("cancelSignIn", []),
    descriptor("signOut", []),
    descriptor("refreshModels", []),
  ],
}
