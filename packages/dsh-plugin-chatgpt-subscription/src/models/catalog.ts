import { LlmError } from "@deepseek-ai/dsh-llm"
import { CATALOG_MAX_AGE_MS, type ModelsErrorCode } from "../contract"
import { type CatalogLookup, mapAccountModels, openAiCatalogLookup } from "./account-models"
import type { CatalogSnapshot } from "./schema"

export interface CatalogPorts {
  now(): number
  epoch(): number
  signal(): AbortSignal
  load(): Promise<CatalogSnapshot | undefined>
  save(snapshot: CatalogSnapshot): Promise<void>
  clear(): Promise<void>
  fetchModels(accessToken: string, signal?: AbortSignal): Promise<unknown>
  accessToken(): Promise<string>
  onChange(): void
}

function isMissingCredential(error: unknown): boolean {
  return error instanceof LlmError && error.code === "MISSING_CREDENTIAL"
}

function sameModels(left: CatalogSnapshot | undefined, right: CatalogSnapshot): boolean {
  if (left === undefined) return false
  return (
    JSON.stringify({ models: left.models, hidden: left.hidden }) ===
    JSON.stringify({ models: right.models, hidden: right.hidden })
  )
}

export class ModelCatalog {
  private snapshot: CatalogSnapshot | undefined
  private modelsError: ModelsErrorCode | null = null
  private inflight: { epoch: number; generation: number; promise: Promise<void> } | undefined
  private generation = 0
  private writeChain: Promise<void> = Promise.resolve()

  constructor(
    private readonly ports: CatalogPorts,
    private readonly lookup: CatalogLookup = openAiCatalogLookup(),
  ) {}

  async start(): Promise<void> {
    this.snapshot = await this.ports.load()
  }

  current(): CatalogSnapshot | undefined {
    return this.snapshot
  }

  error(): ModelsErrorCode | null {
    return this.modelsError
  }

  refreshIfStale(): Promise<void> {
    return this.refresh(false)
  }

  refresh(force: boolean): Promise<void> {
    const epoch = this.ports.epoch()
    const generation = this.generation
    if (this.inflight?.epoch === epoch && this.inflight.generation === generation) {
      return this.inflight.promise
    }
    if (!force && this.isFresh()) return Promise.resolve()
    const pending = this.doRefresh(epoch, generation).finally(() => {
      if (this.inflight?.promise === pending) this.inflight = undefined
    })
    this.inflight = { epoch, generation, promise: pending }
    return pending
  }

  async clear(): Promise<void> {
    this.generation += 1
    const hadSnapshot = this.snapshot !== undefined
    this.snapshot = undefined
    this.modelsError = null
    await this.enqueueWrite(async () => {
      await this.ports.clear()
    })
    if (hadSnapshot) this.ports.onChange()
  }

  private isCurrent(epoch: number, generation: number): boolean {
    return this.ports.epoch() === epoch && this.generation === generation
  }

  private isFresh(): boolean {
    if (this.snapshot?.models.some((model) => model.supportsFastMode === undefined) === true) {
      return false
    }
    const updatedAt = this.snapshot?.updatedAt ?? 0
    return this.ports.now() - updatedAt < CATALOG_MAX_AGE_MS
  }

  private async doRefresh(epoch: number, generation: number): Promise<void> {
    const signal = this.ports.signal()
    let token: string
    try {
      token = await this.ports.accessToken()
    } catch (error) {
      if (isMissingCredential(error)) return
      if (this.isCurrent(epoch, generation)) this.modelsError = "models-refresh-failed"
      return
    }
    if (!this.isCurrent(epoch, generation)) return
    let response: unknown
    try {
      response = await this.ports.fetchModels(token, signal)
    } catch {
      if (this.isCurrent(epoch, generation)) this.modelsError = "models-refresh-failed"
      return
    }
    if (!this.isCurrent(epoch, generation)) return
    let mapped: ReturnType<typeof mapAccountModels>
    try {
      mapped = mapAccountModels(response, this.lookup)
    } catch {
      if (this.isCurrent(epoch, generation)) this.modelsError = "models-refresh-failed"
      return
    }
    const next: CatalogSnapshot = {
      models: mapped.models,
      hidden: mapped.hidden,
      updatedAt: this.ports.now(),
    }
    const changed = !sameModels(this.snapshot, next)
    try {
      await this.enqueueWrite(async () => {
        if (!this.isCurrent(epoch, generation)) return
        await this.ports.save(next)
      })
    } catch {
      if (this.isCurrent(epoch, generation)) this.modelsError = "models-refresh-failed"
      return
    }
    if (!this.isCurrent(epoch, generation)) return
    this.snapshot = next
    this.modelsError = null
    if (changed) this.ports.onChange()
  }

  private enqueueWrite<T>(job: () => Promise<T>): Promise<T> {
    const run = this.writeChain.then(job, job)
    this.writeChain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }
}
