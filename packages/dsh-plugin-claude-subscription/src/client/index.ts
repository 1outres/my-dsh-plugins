import { FAST_MODE_PACKAGE, FAST_MODE_SERVICE } from "../fast-mode/contract"

export const inject = ["remote"]

const codec = {
  mode: "strict" as const,
  typeSymbol: `${FAST_MODE_PACKAGE}/json`,
  create: () => ({ parse: (value: unknown) => value }),
}

function parameter(name: string) {
  return { name, wire: name, source: "json" as const, codec }
}

function descriptor(name: string, parameters: readonly ReturnType<typeof parameter>[]) {
  return {
    id: `${FAST_MODE_PACKAGE}#${name}`,
    service: FAST_MODE_SERVICE,
    namespace: FAST_MODE_SERVICE,
    method: name,
    invocation: { kind: "direct" as const },
    parameters,
    result: codec,
  }
}

export const CONTRIBUTION = {
  package: FAST_MODE_PACKAGE,
  descriptors: [
    descriptor("status", [parameter("sessionId"), parameter("model")]),
    descriptor("setEnabled", [parameter("sessionId"), parameter("enabled")]),
  ],
}

interface RemoteService {
  $mount(contribution: unknown): Promise<() => Promise<void>>
}

export interface ClientContext {
  remote: RemoteService
}

export async function apply(ctx: ClientContext): Promise<void> {
  await ctx.remote.$mount(CONTRIBUTION)
}
