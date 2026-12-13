import { randomUUID } from "node:crypto"
import type { Context } from "@deepseek-ai/cordis"
import type {} from "@deepseek-ai/dsh-agent-default-model"
import type {} from "@deepseek-ai/dsh-llm"
import type {} from "@deepseek-ai/dsh-tools"
import { Config, type PaperReaderConfig } from "./config"
import { createPaperReaderApi } from "./host/api"
import { AudioCoordinator } from "./host/audio/coordinator"
import { HttpTtsClient } from "./host/audio/tts-client"
import type { Clock } from "./host/contract"
import { EventBus } from "./host/events"
import { extractPdf } from "./host/extract/pdf"
import { enrichFromArxiv, fetchPaper, globalFetchPort, PaperSearch } from "./host/fetch"
import { PaperOpener } from "./host/open"
import { expandHome } from "./host/paths"
import { PaperReaderRemoteService } from "./host/remote"
import { PaperReaderService } from "./host/service"
import { JsonPaperStore } from "./host/store"
import { TimerScheduler } from "./host/timer"
import { createPaperReaderTool } from "./host/tool"
import { createHeadingClassifier } from "./host/translate/classify"
import { resolveTranslationRoute } from "./host/translate/route"
import { TranslationCoordinator } from "./host/translate/worker"
import { PAPER_READER_EVENTS } from "./shared/remote"

export const name = "paper-reader"

export const inject = ["tools", "llm", "agentDefaultModel"]

export { Config }

interface HostEvents extends Record<string, unknown> {
  [PAPER_READER_EVENTS.timerExpired]: { paperId: string; memoPromptSeq: number }
}

export async function apply(ctx: Context, config: PaperReaderConfig): Promise<void> {
  const clock: Clock = { now: () => Date.now() }
  const store = new JsonPaperStore(expandHome(config.papersDir), clock)
  await store.initialize()

  const llm = { stream: (options: Parameters<typeof ctx.llm.stream>[0]) => ctx.llm.stream(options) }
  const route = () =>
    resolveTranslationRoute(config.provider.get(), config.model.get(), () =>
      ctx.agentDefaultModel.currentSelection(),
    )
  const events = new EventBus<HostEvents>()
  const translation = new TranslationCoordinator({
    store,
    llm,
    clock,
    settings: {
      route,
      batchSize: () => config.translationBatchSize.get(),
      concurrency: config.translationConcurrency,
      timeoutMs: config.translationTimeoutMs,
    },
  })
  ctx.effect(() => () => translation.dispose(), "paper-reader: translation workers")
  const timers = new TimerScheduler(store, clock, {
    expired: (paperId, memoPromptSeq) =>
      events.emit(PAPER_READER_EVENTS.timerExpired, { paperId, memoPromptSeq }),
  })
  ctx.effect(() => () => timers.dispose(), "paper-reader: timers")

  const opener = new PaperOpener({
    store,
    clock,
    ids: { next: () => randomUUID() },
    fetchPaper: (url) => fetchPaper(url, globalFetchPort),
    extractPdf,
    classify: () =>
      config.classificationFallback
        ? createHeadingClassifier(llm, route, config.translationTimeoutMs)
        : undefined,
    timerMinutes: () => config.defaultTimerMinutes,
    enrichPdfMetadata: (document) => enrichFromArxiv(document, globalFetchPort),
  })
  const service = new PaperReaderService({
    store,
    clock,
    opener,
    search: new PaperSearch(globalFetchPort),
    translation,
    timers,
  })

  ctx.effect(() => ctx.tools.register(createPaperReaderTool(service)), "paper-reader: tool")
  const audio = new AudioCoordinator({
    store,
    root: expandHome(config.papersDir),
    tts: new HttpTtsClient(
      () => config.ttsUrl.get(),
      () => config.ttsTimeoutMs.get(),
    ),
    settings: {
      batchSize: () => config.ttsBatchSize.get(),
      autoGenerate: () => config.autoGenerateAudio.get(),
      gapMs: 350,
    },
  })
  ctx.effect(() => () => audio.dispose(), "paper-reader: audio generation")
  new PaperReaderRemoteService(ctx, createPaperReaderApi(service, audio))

  await timers.resume()
  void translation.resume()
  void audio.resume().catch(() => undefined)
}
