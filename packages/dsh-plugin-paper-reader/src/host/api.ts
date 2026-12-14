import type { AudioDetail } from "../shared/audio"
import type { LibrarySnapshot, PaperId, PaperReaderOutcome, PaperWatchFrame } from "../shared/model"
import type { PaperReaderRemoteApi } from "../shared/remote"
import { createAsyncQueue } from "./async-queue"
import type { AudioCoordinator } from "./audio/coordinator"
import { errorOf, fail, outcome } from "./errors"
import type { PaperReaderService } from "./service"

function sync<T>(operation: () => T): Promise<PaperReaderOutcome<T>> {
  return outcome(async () => operation())
}

async function* watchLibrary(
  service: PaperReaderService,
  signal?: AbortSignal,
): AsyncIterable<PaperReaderOutcome<LibrarySnapshot>> {
  const queue = createAsyncQueue<true>()
  const unsubscribe = service.watchLibrary(() => queue.push(true))
  try {
    yield await sync(() => service.library())
    for (;;) {
      if (signal?.aborted === true) return
      const next = await queue.take(signal)
      if (next === undefined) return
      // Coalesce bursts: one fresh snapshot covers every queued change.
      while (await takeReady(queue)) {}
      yield await sync(() => service.library())
    }
  } finally {
    unsubscribe()
    queue.close()
  }
}

async function takeReady(queue: ReturnType<typeof createAsyncQueue<true>>): Promise<boolean> {
  const controller = new AbortController()
  const pending = queue.take(controller.signal)
  controller.abort()
  return (await pending) !== undefined
}

async function* watchPaper(
  service: PaperReaderService,
  paperId: PaperId,
  signal?: AbortSignal,
): AsyncIterable<PaperReaderOutcome<PaperWatchFrame>> {
  const queue = createAsyncQueue<PaperWatchFrame>()
  // Subscribe before the initial read so no committed change is missed.
  const unsubscribe = service.watchPaper(paperId, (frame) => queue.push(frame))
  try {
    let initialRevision: number
    try {
      const detail = service.detail(paperId)
      initialRevision = detail.revision
      yield { status: "ok", value: { kind: "detail", value: detail } }
    } catch (error) {
      yield { status: "error", error: errorOf(error) }
      return
    }
    for (;;) {
      if (signal?.aborted === true) return
      const frame = await queue.take(signal)
      if (frame === undefined) return
      if (frame.kind !== "detail" && frame.revision <= initialRevision) continue
      yield { status: "ok", value: frame }
    }
  } finally {
    unsubscribe()
    queue.close()
  }
}

async function* watchAudio(
  audio: AudioCoordinator,
  paperId: PaperId,
  signal?: AbortSignal,
): AsyncIterable<PaperReaderOutcome<AudioDetail>> {
  const queue = createAsyncQueue<true>()
  const unsubscribe = audio.watch(paperId, () => queue.push(true))
  try {
    yield await outcome(() => audio.detail(paperId))
    for (;;) {
      if (signal?.aborted === true) return
      const next = await queue.take(signal)
      if (next === undefined) return
      while (await takeReady(queue)) {}
      yield await outcome(() => audio.detail(paperId))
    }
  } finally {
    unsubscribe()
    queue.close()
  }
}

/** Remote API: business failures become outcomes; both watch streams clean up on abort. */
/** What the panel needs to consult a Session about a paper. */
export interface ConsultPort {
  target(paperId: PaperId): Promise<import("../shared/consult").ConsultTarget>
  set(paperId: PaperId, sessionId: string): Promise<void>
}

export function createPaperReaderApi(
  service: PaperReaderService,
  audio: AudioCoordinator,
  consult?: ConsultPort,
): PaperReaderRemoteApi {
  const consultPort = (): ConsultPort => {
    if (consult === undefined) fail("invalid_input", "Consultation is not available.")
    return consult
  }
  return {
    library: () => sync(() => service.library()),
    paper: (paperId) => sync(() => service.detail(paperId)),
    section: (paperId, sectionId) => sync(() => service.section(paperId, sectionId)),
    watchLibrary: (signal) => watchLibrary(service, signal),
    watchPaper: (paperId, signal) => watchPaper(service, paperId, signal),
    open: (input) => outcome(async () => (await service.open(input)).record.summary),
    uploadPdf: (input) => outcome(async () => (await service.uploadPdf(input)).record.summary),
    search: (query, limit) => outcome(() => service.search(query, limit ?? 5)),
    retryTranslation: (paperId) => outcome(() => service.retryTranslation(paperId)),
    saveMemo: (paperId, baseRevision, memo) =>
      outcome(() => service.saveMemo(paperId, baseRevision, memo)),
    updateTimer: (paperId, action) => outcome(() => service.updateTimer(paperId, action)),
    exportMarkdown: (paperId) => outcome(() => service.exportMarkdown(paperId)),
    audio: (paperId) => outcome(() => audio.detail(paperId)),
    watchAudio: (paperId, signal) => watchAudio(audio, paperId, signal),
    generateAudio: (paperId) => outcome(() => audio.generate(paperId)),
    cancelAudio: (paperId) =>
      outcome(async () => {
        audio.cancel(paperId)
        return (await audio.detail(paperId)).progress
      }),
    audioClip: (paperId, sentenceId, lang) => outcome(() => audio.clip(paperId, sentenceId, lang)),
    exportMp3: (paperId, order) => outcome(() => audio.exportMp3(paperId, order)),
    ttsHealth: () => outcome(() => audio.health()),
    figureImage: (paperId, figureId) => outcome(() => service.figureImage(paperId, figureId)),
    reextract: (paperId) =>
      outcome(async () => {
        service.record(paperId)
        await audio.forget(paperId)
        return await service.reextract(paperId)
      }),
    consultTarget: (paperId) =>
      outcome(() => {
        service.record(paperId)
        return consultPort().target(paperId)
      }),
    setConsultSession: (paperId, sessionId) =>
      outcome(async () => {
        service.record(paperId)
        if (typeof sessionId !== "string" || sessionId.trim() === "") {
          fail("invalid_input", "A session id is required.")
        }
        await consultPort().set(paperId, sessionId)
        return await consultPort().target(paperId)
      }),
  }
}
