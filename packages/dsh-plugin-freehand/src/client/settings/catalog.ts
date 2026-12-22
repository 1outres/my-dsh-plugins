import type { ModelRoute } from "../../core/types"
import type { RemoteResult } from "../remote-types"
import { createStore, type Store } from "../store"

export interface CatalogModel {
  readonly id: string
  readonly name: string
}

export interface CatalogProvider {
  readonly id: string
  readonly name: string
  readonly models: readonly CatalogModel[]
}

export type CatalogState =
  | { readonly status: "loading" }
  | {
      readonly status: "ready"
      readonly providers: readonly CatalogProvider[]
      readonly partial: boolean
    }
  | { readonly status: "failed"; readonly message: string }

export interface ModelsRemote {
  catalog(): Promise<
    RemoteResult<{
      readonly groups: readonly CatalogProvider[]
      readonly failures: readonly unknown[]
    }>
  >
}

export interface CatalogSource {
  readonly store: Store<CatalogState>
  load(): Promise<void>
}

export interface ModelChoice extends ModelRoute {
  readonly key: string
  readonly providerName: string
  readonly modelName: string
  readonly offered: boolean
}

export interface ProviderChoices {
  readonly provider: string
  readonly providerName: string
  readonly models: readonly ModelChoice[]
}

export function createCatalogSource(remote: ModelsRemote): CatalogSource {
  const store = createStore<CatalogState>({ status: "loading" })
  let generation = 0
  return {
    store,
    load: async () => {
      generation += 1
      const current = generation
      let next: CatalogState
      try {
        const result = await remote.catalog()
        next = result.ok
          ? {
              status: "ready",
              providers: result.value.groups,
              partial: result.value.failures.length > 0,
            }
          : { status: "failed", message: result.error.message }
      } catch (error) {
        next = { status: "failed", message: error instanceof Error ? error.message : String(error) }
      }
      if (current === generation) store.set(next)
    },
  }
}

export function modelKey(route: ModelRoute): string {
  return `${route.provider}\u0000${route.model}`
}

export function listedModels(
  routes: readonly ModelRoute[],
  providers: readonly CatalogProvider[],
): ModelChoice[] {
  return routes.map((route) => {
    const provider = providers.find((entry) => entry.id === route.provider)
    const model = provider?.models.find((entry) => entry.id === route.model)
    return provider !== undefined && model !== undefined
      ? offeredChoice(provider, model)
      : {
          key: modelKey(route),
          provider: route.provider,
          model: route.model,
          providerName: provider?.name ?? route.provider,
          modelName: route.model,
          offered: false,
        }
  })
}

export function addableModels(
  routes: readonly ModelRoute[],
  providers: readonly CatalogProvider[],
): ProviderChoices[] {
  const listed = new Set(routes.map(modelKey))
  return providers.flatMap((provider) => {
    const models = provider.models
      .map((model) => offeredChoice(provider, model))
      .filter((choice) => !listed.has(choice.key))
    return models.length === 0
      ? []
      : [{ provider: provider.id, providerName: provider.name, models }]
  })
}

function offeredChoice(provider: CatalogProvider, model: CatalogModel): ModelChoice {
  const route = { provider: provider.id, model: model.id }
  return {
    key: modelKey(route),
    ...route,
    providerName: provider.name,
    modelName: model.name,
    offered: true,
  }
}
