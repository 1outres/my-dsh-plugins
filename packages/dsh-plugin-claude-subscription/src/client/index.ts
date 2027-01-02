import { PROVIDER_ID } from "../contract"
import { FAST_MODE_PACKAGE, FAST_MODE_SERVICE } from "../fast-mode/contract"
import {
  FAST_MODE_REGISTRY_SERVICE,
  isFastModeRegistry,
  isFastModeRemote,
} from "./fast-mode-registry"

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

interface ClientScope {
  get(name: string): unknown
  effect(effect: () => (() => void) | undefined, label?: string): void
}

export interface ClientContext {
  remote: RemoteService
  inject(deps: string[], callback: (scope: ClientScope) => void): void
}

export async function apply(ctx: ClientContext): Promise<void> {
  await ctx.remote.$mount(CONTRIBUTION)
  ctx.inject(["remote:claudeSubscriptionFastMode", FAST_MODE_REGISTRY_SERVICE], (scope) => {
    const remote = scope.get("remote:claudeSubscriptionFastMode")
    if (!isFastModeRemote(remote)) return
    const registry = scope.get(FAST_MODE_REGISTRY_SERVICE)
    if (!isFastModeRegistry(registry)) return
    scope.effect(
      () => registry.register({ provider: PROVIDER_ID, remote }),
      "claude-subscription: fast mode registry",
    )
  })
}
