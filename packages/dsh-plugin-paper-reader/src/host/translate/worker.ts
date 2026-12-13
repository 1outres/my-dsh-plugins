import type {
  PaperId,
  PaperReaderRecord,
  PaperSection,
  PaperWatchFrame,
  SentenceBlock,
  TranslationProgress,
} from "../../shared/model"
import type { Clock, LlmPort, PaperStore } from "../contract"
import { fail, safeMessage } from "../errors"
import { TranslationAttemptError, type TranslationRoute, translateBatch } from "./llm"
import type { TranslationInput } from "./prompt"

export const BATCH_CHARACTER_LIMIT = 12_000
export const RETRY_DELAYS_MS = [1_000, 4_000, 16_000] as const
export const RETRY_JITTER = 0.2

export interface TranslationSettings {
  /** Resolve the provider/model when a worker starts; throws translation_unavailable. */
  route(): TranslationRoute
  batchSize(): number
  readonly concurrency: number
  readonly timeoutMs: number
  readonly maxTokens?: number
}

export interface TranslationDeps {
  readonly store: PaperStore
  readonly llm: LlmPort
  readonly clock: Clock
  readonly settings: TranslationSettings
  /** Abortable delay; injectable for deterministic tests. */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  /** Random source in [0, 1) for retry jitter. */
  readonly random?: () => number
}

/** Count sentence blocks and completed translations of a record. */
export function countProgress(sections: readonly PaperSection[]): {
  total: number
  completed: number
} {
  let total = 0
  let completed = 0
  for (const section of sections) {
    for (const block of section.blocks) {
      if (block.kind !== "sentence") continue
      total++
      if (block.ja !== null) completed++
    }
  }
  return { total, completed }
}

/**
 * Plan batches of consecutive pending sentences. A batch never crosses a
 * section boundary, an equation/code block, or a completed sentence, and stays
 * within `batchSize` sentences and `characterLimit` English characters.
 */
export function planBatches(
  sections: readonly PaperSection[],
  batchSize: number,
  characterLimit = BATCH_CHARACTER_LIMIT,
): TranslationInput[][] {
  const batches: TranslationInput[][] = []
  let current: TranslationInput[] = []
  let characters = 0
  const close = (): void => {
    if (current.length > 0) batches.push(current)
    current = []
    characters = 0
  }
  const ordered = [...sections].sort((left, right) => left.sourceOrder - right.sourceOrder)
  for (const section of ordered) {
    if (section.bucket === "references") continue
    for (const block of section.blocks) {
      if (block.kind !== "sentence" || block.ja !== null) {
        close()
        continue
      }
      if (
        current.length >= batchSize ||
        (current.length > 0 && characters + block.en.length > characterLimit)
      ) {
        close()
      }
      current.push({ id: block.id, en: block.en })
      characters += block.en.length
    }
    close()
  }
  close()
  return batches
}

/** Apply validated translations by sentence id; only `ja: null` sentences change. */
export function applyTranslations(
  record: PaperReaderRecord,
  translations: ReadonlyMap<string, string>,
): { record: PaperReaderRecord; sectionIds: string[] } {
  const sectionIds: string[] = []
  const sections = record.sections.map((section) => {
    let changed = false
    const blocks = section.blocks.map((block) => {
      if (block.kind !== "sentence" || block.ja !== null) return block
      const ja = translations.get(block.id)
      if (ja === undefined) return block
      changed = true
      return { ...block, ja } satisfies SentenceBlock
    })
    if (!changed) return section
    sectionIds.push(section.id)
    return { ...section, blocks }
  })
  return { record: { ...record, sections }, sectionIds }
}

const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new TranslationAttemptError("aborted", "Translation was cancelled."))
      return
    }
    const handle = setTimeout(() => {
      signal.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(handle)
      reject(new TranslationAttemptError("aborted", "Translation was cancelled."))
    }
    signal.addEventListener("abort", onAbort, { once: true })
  })

class FinalFailure extends Error {
  readonly unavailable: boolean
  constructor(message: string, unavailable: boolean) {
    super(message)
    this.unavailable = unavailable
  }
}

/**
 * Background translation coordinator: one worker per paper, global concurrency,
 * resume after restart, per-batch commits. Never writes to a Session or chat.
 */
export class TranslationCoordinator {
  readonly #deps: TranslationDeps
  readonly #sleep: (ms: number, signal: AbortSignal) => Promise<void>
  readonly #random: () => number
  readonly #waiting: PaperId[] = []
  readonly #active = new Map<PaperId, Promise<void>>()
  readonly #controller = new AbortController()
  #idleWaiters: (() => void)[] = []

  constructor(deps: TranslationDeps) {
    this.#deps = deps
    this.#sleep = deps.sleep ?? defaultSleep
    this.#random = deps.random ?? Math.random
  }

  /** True while the paper is queued or has a live worker. */
  isScheduled(paperId: PaperId): boolean {
    return this.#active.has(paperId) || this.#waiting.includes(paperId)
  }

  /** Queue a paper for translation without duplicating a waiting or live worker. */
  async enqueue(paperId: PaperId): Promise<TranslationProgress> {
    const record = this.#deps.store.get(paperId)
    if (record === undefined) fail("paper_not_found", "The paper is not in the library.")
    if (this.#controller.signal.aborted || this.isScheduled(paperId)) return record.translation
    const counts = countProgress(record.sections)
    const pendingBatches = planBatches(record.sections, 1).length
    if (pendingBatches === 0) {
      const progress = await this.#commitProgress(paperId, (current) => ({
        ...current,
        ...counts,
        status: "complete",
        error: null,
        nextRetryAt: null,
      }))
      return progress
    }
    this.#waiting.push(paperId)
    const progress = await this.#commitProgress(paperId, (current) => ({
      ...current,
      ...counts,
      status: "queued",
      error: null,
      attempt: 0,
      nextRetryAt: null,
    }))
    this.#pump()
    return progress
  }

  /** Requeue only pending sentences after an error; single-flight per paper. */
  async retry(paperId: PaperId): Promise<TranslationProgress> {
    return await this.enqueue(paperId)
  }

  /** Resume queued, running, error, and never-started records with pending sentences. */
  async resume(): Promise<void> {
    for (const record of this.#deps.store.list()) {
      if (record.translation.status === "complete") continue
      try {
        await this.enqueue(record.summary.id)
      } catch {
        // A record that cannot be updated keeps its stored state.
      }
    }
  }

  /** Resolve when no paper is queued or running (tests and shutdown). */
  async whenIdle(): Promise<void> {
    if (this.#active.size === 0 && this.#waiting.length === 0) return
    await new Promise<void>((resolve) => this.#idleWaiters.push(resolve))
  }

  /** Abort live streams and delays; no partial batch is committed afterwards. */
  dispose(): void {
    this.#controller.abort()
    this.#waiting.length = 0
  }

  #pump(): void {
    while (
      !this.#controller.signal.aborted &&
      this.#active.size < Math.max(1, this.#deps.settings.concurrency) &&
      this.#waiting.length > 0
    ) {
      const paperId = this.#waiting.shift()
      if (paperId === undefined || this.#active.has(paperId)) continue
      const run = this.#run(paperId)
        .catch(() => {})
        .finally(() => {
          this.#active.delete(paperId)
          this.#pump()
          if (this.#active.size === 0 && this.#waiting.length === 0) {
            const waiters = this.#idleWaiters
            this.#idleWaiters = []
            for (const resolve of waiters) resolve()
          }
        })
      this.#active.set(paperId, run)
    }
  }

  async #run(paperId: PaperId): Promise<void> {
    const signal = this.#controller.signal
    let route: TranslationRoute
    try {
      route = this.#deps.settings.route()
    } catch (error) {
      await this.#commitProgress(paperId, (current) => ({
        ...current,
        status: "error",
        error: safeMessage(
          `translation_unavailable: ${error instanceof Error ? error.message : String(error)}`,
          300,
        ),
        nextRetryAt: null,
      }))
      return
    }
    await this.#commitProgress(paperId, (current) => ({
      ...current,
      status: "running",
      provider: route.provider,
      model: route.model,
      attempt: 0,
      error: null,
      nextRetryAt: null,
    }))
    try {
      for (;;) {
        if (signal.aborted) return
        const record = this.#deps.store.get(paperId)
        if (record === undefined) return
        const batches = planBatches(record.sections, Math.max(1, this.#deps.settings.batchSize()))
        const batch = batches[0]
        if (batch === undefined) {
          await this.#commitProgress(paperId, (current) => ({
            ...current,
            status: "complete",
            attempt: 0,
            error: null,
            nextRetryAt: null,
          }))
          return
        }
        await this.#translate(paperId, batch, route, 0)
      }
    } catch (error) {
      if (signal.aborted) return
      const unavailable = error instanceof FinalFailure && error.unavailable
      const message = error instanceof Error ? error.message : String(error)
      await this.#commitProgress(paperId, (current) => ({
        ...current,
        status: "error",
        error: safeMessage(
          `${unavailable ? "translation_unavailable" : "translation_failed"}: ${message}`,
          300,
        ),
        nextRetryAt: null,
      })).catch(() => {})
    }
  }

  async #translate(
    paperId: PaperId,
    batch: readonly TranslationInput[],
    route: TranslationRoute,
    attempt: number,
  ): Promise<void> {
    const signal = this.#controller.signal
    try {
      const translations = await translateBatch(this.#deps.llm, batch, {
        route,
        signal,
        timeoutMs: this.#deps.settings.timeoutMs,
        ...(this.#deps.settings.maxTokens === undefined
          ? {}
          : { maxTokens: this.#deps.settings.maxTokens }),
      })
      if (signal.aborted) throw new TranslationAttemptError("aborted", "Translation was cancelled.")
      await this.#commitBatch(paperId, translations)
      return
    } catch (error) {
      const failure =
        error instanceof TranslationAttemptError
          ? error
          : new TranslationAttemptError(
              "error",
              error instanceof Error ? error.message : String(error),
            )
      if (failure.kind === "aborted" || signal.aborted) throw failure
      if (failure.kind === "unavailable") throw new FinalFailure(failure.message, true)
      if (attempt >= RETRY_DELAYS_MS.length) throw new FinalFailure(failure.message, false)
      const base = RETRY_DELAYS_MS[attempt] ?? 16_000
      const delay = Math.round(base * (1 + RETRY_JITTER * this.#random()))
      const nextAttempt = attempt + 1
      await this.#commitProgress(paperId, (current) => ({
        ...current,
        attempt: nextAttempt,
        error: safeMessage(failure.message, 300),
        nextRetryAt: this.#deps.clock.now() + delay,
      }))
      await this.#sleep(delay, signal)
      const split =
        (failure.kind === "invalid" || failure.kind === "max-tokens") && batch.length > 1
      if (!split) {
        await this.#translate(paperId, batch, route, nextAttempt)
        return
      }
      const middle = Math.ceil(batch.length / 2)
      await this.#translate(paperId, batch.slice(0, middle), route, nextAttempt)
      await this.#translate(paperId, batch.slice(middle), route, nextAttempt)
    }
  }

  async #commitBatch(paperId: PaperId, translations: ReadonlyMap<string, string>): Promise<void> {
    let affected: string[] = []
    await this.#deps.store.update(
      paperId,
      (record) => {
        const applied = applyTranslations(record, translations)
        affected = applied.sectionIds
        const counts = countProgress(applied.record.sections)
        return {
          ...applied.record,
          translation: {
            ...record.translation,
            ...counts,
            status: "running",
            attempt: 0,
            error: null,
            nextRetryAt: null,
            updatedAt: this.#deps.clock.now(),
          },
        }
      },
      (record) => this.#frames(record, affected),
    )
  }

  async #commitProgress(
    paperId: PaperId,
    change: (current: TranslationProgress) => TranslationProgress,
  ): Promise<TranslationProgress> {
    const record = await this.#deps.store.update(
      paperId,
      (current) => ({
        ...current,
        translation: { ...change(current.translation), updatedAt: this.#deps.clock.now() },
      }),
      (current) => this.#frames(current, []),
    )
    return record.translation
  }

  #frames(record: PaperReaderRecord, sectionIds: readonly string[]): PaperWatchFrame[] {
    const base = {
      paperId: record.summary.id,
      revision: record.revision,
      serverNow: this.#deps.clock.now(),
    }
    return [
      { kind: "translation", ...base, value: record.translation },
      ...sectionIds.map((sectionId): PaperWatchFrame => ({ kind: "section", ...base, sectionId })),
    ]
  }
}
