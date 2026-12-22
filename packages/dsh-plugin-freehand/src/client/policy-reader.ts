import { MODEL_POLICY_SERVICE, type ModelPolicy } from "../core/model-policy"
import type { RemoteResult } from "./remote-types"
import { createStore, type Store } from "./store"

const PACKAGE = "@loutres/dsh-plugin-freehand"

const codec = {
  mode: "strict" as const,
  typeSymbol: `${PACKAGE}/json`,
  create: () => ({ parse: (value: unknown) => value }),
}

export const POLICY_CONTRIBUTION = {
  package: PACKAGE,
  descriptors: [
    {
      id: `${PACKAGE}#model-policy`,
      service: MODEL_POLICY_SERVICE,
      namespace: MODEL_POLICY_SERVICE,
      method: "read",
      invocation: { kind: "direct" as const },
      parameters: [],
      result: codec,
    },
  ],
}

export type PolicyState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly policy: ModelPolicy }
  | { readonly status: "failed"; readonly message: string }

interface PolicyNamespace {
  read(): Promise<RemoteResult<ModelPolicy>>
}

export interface PolicyRemoteMount {
  $mount(contribution: typeof POLICY_CONTRIBUTION): Promise<() => Promise<void>>
}

export interface PolicySource {
  readonly store: Store<PolicyState>
  load(): Promise<void>
  dispose(): void
}

export function createPolicySource(
  remote: PolicyRemoteMount,
  get: (name: string) => unknown,
): PolicySource {
  const store = createStore<PolicyState>({ status: "loading" })
  let mounting: Promise<PolicyNamespace> | undefined
  let unmount: (() => Promise<void>) | undefined
  let disposed = false

  const namespace = (): Promise<PolicyNamespace> => {
    if (mounting !== undefined) return mounting
    const pending = (async () => {
      const dispose = await remote.$mount(POLICY_CONTRIBUTION)
      if (disposed) {
        await dispose()
        throw new Error("freehand: the model policy reader is closed")
      }
      unmount = dispose
      const found = get(`remote.${MODEL_POLICY_SERVICE}`)
      if (found === undefined) {
        throw new Error(`freehand: remote.${MODEL_POLICY_SERVICE} is not mounted`)
      }
      return found as PolicyNamespace
    })()
    mounting = pending.catch((error: unknown) => {
      mounting = undefined
      throw error
    })
    return mounting
  }

  return {
    store,
    load: async () => {
      try {
        const result = await (await namespace()).read()
        store.set(
          result.ok
            ? { status: "ready", policy: result.value }
            : { status: "failed", message: result.error.message },
        )
      } catch (error) {
        store.set({
          status: "failed",
          message: error instanceof Error ? error.message : String(error),
        })
      }
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      const pending = unmount
      unmount = undefined
      void pending?.().catch(() => undefined)
    },
  }
}
