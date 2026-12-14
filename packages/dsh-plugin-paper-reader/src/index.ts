import { randomUUID } from "node:crypto"
import { join } from "node:path"
import type { Context } from "@deepseek-ai/cordis"
import type {} from "@deepseek-ai/dsh-agent-default-model"
import type {} from "@deepseek-ai/dsh-llm"
import type {} from "@deepseek-ai/dsh-tools"
import { Config, type PaperReaderConfig } from "./config"
import { createPaperReaderApi } from "./host/api"
import { AudioCoordinator } from "./host/audio/coordinator"
import { writeScripts } from "./host/audio/script"
import { HttpTtsClient } from "./host/audio/tts-client"
import { fixMissingConclusions } from "./host/conclusion-fix"
import { ConsultStore } from "./host/consult"
import type { Clock } from "./host/contract"
import { EventBus } from "./host/events"
import { HttpOcrClient } from "./host/extract/ocr"
import { extractPdf } from "./host/extract/pdf"
import { createPdfExtractor } from "./host/extract/smart-pdf"
import { enrichFromArxiv, fetchPaper, globalFetchPort, PaperSearch } from "./host/fetch"
import { backfillFigures } from "./host/figures-backfill"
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

  const tts = new HttpTtsClient(
    () => config.ttsUrl.get(),
    () => config.ttsTimeoutMs.get(),
  )
  const readPdf = createPdfExtractor({
    beforeOcr: () => tts.unload(),
    ocr: new HttpOcrClient(
      () => config.ocrUrl.get(),
      () => config.ocrTimeoutMs.get(),
    ),
    enabled: () => config.useOcr.get(),
    tmpDir: join(expandHome(config.papersDir), ".paper-reader", "tmp"),
    warn: (message) => console.warn(message),
  })
  const opener = new PaperOpener({
    store,
    clock,
    ids: { next: () => randomUUID() },
    fetchPaper: (url) => fetchPaper(url, globalFetchPort, readPdf),
    extractPdf: readPdf,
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

  const consultStore = new ConsultStore(expandHome(config.papersDir))
  ctx.effect(
    () =>
      ctx.tools.register(
        createPaperReaderTool(service, {
          remember: (paperId, sessionId, replace) => consultStore.set(paperId, sessionId, replace),
        }),
      ),
    "paper-reader: tool",
  )
  const consult = {
    target: async (paperId: string) => {
      const effort = config.consultReasoningEffort.get().trim()
      return {
        paperId,
        sessionId: await consultStore.get(paperId),
        cwd: expandHome(config.papersDir),
        preset: config.consultPreset.get(),
        provider: config.consultProvider.get(),
        model: config.consultModel.get(),
        reasoningEffort: effort === "" ? null : effort,
      }
    },
    set: (paperId: string, sessionId: string) => consultStore.set(paperId, sessionId),
  }
  const audio = new AudioCoordinator({
    store,
    root: expandHome(config.papersDir),
    tts,
    script: {
      id: () =>
        config.readingScript.get()
          ? `${config.consultProvider.get()}/${config.consultModel.get()}`
          : "none",
      write: (inputs, signal) =>
        writeScripts(llm, inputs, {
          route: { provider: config.consultProvider.get(), model: config.consultModel.get() },
          timeoutMs: 600_000,
          signal,
        }),
    },
    settings: {
      batchSize: () => config.ttsBatchSize.get(),
      autoGenerate: () => config.autoGenerateAudio.get(),
      gapMs: 250,
    },
  })
  ctx.effect(() => () => audio.dispose(), "paper-reader: audio generation")
  new PaperReaderRemoteService(ctx, createPaperReaderApi(service, audio, consult))

  await timers.resume()
  void translation.resume()
  void audio.resume().catch(() => undefined)
  void backfillFigures({ store, extractPdf }).catch(() => undefined)
  void fixMissingConclusions(store).catch(() => undefined)
}
