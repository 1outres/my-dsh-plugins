import type { AudioDetail } from "../shared/audio"
import type { LibrarySnapshot, PaperId, PaperReaderOutcome, PaperWatchFrame } from "../shared/model"
import { PAPER_READER_SERVICE } from "../shared/remote"
import { PAPER_READER_CONTRIBUTION } from "./contribution"
import type {
  ClientContext,
  ClientOutcome,
  PaperReaderRemote,
  RemoteFailure,
  RemoteResult,
  RemoteStreamHandle,
} from "./types"

const BASE_DELAY_MS = 1000
const MAX_DELAY_MS = 30_000

export interface PaperReaderBridgeOptions {
  readonly baseDelayMs?: number
  readonly maxDelayMs?: number
}

type CallFaces = {
  readonly [K in Exclude<keyof PaperReaderRemote, "watchLibrary" | "watchPaper" | "watchAudio">]: (
    ...args: Parameters<PaperReaderRemote[K]>
  ) => Promise<
    Awaited<ReturnType<PaperReaderRemote[K]>> extends RemoteResult<PaperReaderOutcome<infer T>>
      ? ClientOutcome<T>
      : never
  >
}

export interface PaperReaderBridge extends CallFaces {
  watchLibrary(
    onSnapshot: (snapshot: LibrarySnapshot) => void,
    onError: (error: RemoteFailure) => void,
  ): () => void
  watchPaper(
    paperId: PaperId,
    onFrame: (frame: PaperWatchFrame) => void,
    onError: (error: RemoteFailure) => void,
  ): () => void
  watchAudio(
    paperId: PaperId,
    onDetail: (detail: AudioDetail) => void,
    onError: (error: RemoteFailure) => void,
  ): () => void
  dispose(): void
}

function transportFailure(error: unknown): RemoteFailure {
  return { code: "transport", message: error instanceof Error ? error.message : String(error) }
}

function settle<T>(result: RemoteResult<PaperReaderOutcome<T>>): ClientOutcome<T> {
  return result.ok ? result.value : { status: "error", error: result.error }
}

export function createPaperReaderBridge(
  ctx: Pick<ClientContext, "get" | "remote">,
  options: PaperReaderBridgeOptions = {},
): PaperReaderBridge {
  const baseDelayMs = options.baseDelayMs ?? BASE_DELAY_MS
  const maxDelayMs = options.maxDelayMs ?? MAX_DELAY_MS
  const watchers = new Set<() => void>()
  let disposed = false
  let mounting: Promise<PaperReaderRemote> | undefined
  let unmount: (() => Promise<void>) | undefined

  const ensureMounted = (): Promise<PaperReaderRemote> => {
    if (disposed) return Promise.reject(new Error("The paper reader bridge is disposed"))
    if (mounting !== undefined) return mounting
    const pending = (async () => {
      const dispose = await ctx.remote.$mount(PAPER_READER_CONTRIBUTION)
      if (disposed) {
        await dispose()
        throw new Error("The paper reader bridge is disposed")
      }
      unmount = dispose
      const remote = ctx.get(`remote.${PAPER_READER_SERVICE}`)
      if (remote === undefined) throw new Error("The paper reader Remote is not mounted")
      return remote as PaperReaderRemote
    })()
    mounting = pending.catch((error: unknown) => {
      mounting = undefined
      throw error
    })
    return mounting
  }

  const call = async <T>(
    run: (remote: PaperReaderRemote) => Promise<RemoteResult<PaperReaderOutcome<T>>>,
  ): Promise<ClientOutcome<T>> => {
    try {
      return settle(await run(await ensureMounted()))
    } catch (error) {
      return { status: "error", error: transportFailure(error) }
    }
  }

  const watch = <T>(
    open: (remote: PaperReaderRemote) => RemoteStreamHandle<PaperReaderOutcome<T>>,
    onValue: (value: T) => void,
    onError: (error: RemoteFailure) => void,
  ): (() => void) => {
    let stopped = false
    let handle: RemoteStreamHandle<PaperReaderOutcome<T>> | undefined
    let backoffMs = baseDelayMs
    let wakeTimer: ReturnType<typeof setTimeout> | undefined
    const stop = (): void => {
      if (stopped) return
      stopped = true
      if (wakeTimer !== undefined) clearTimeout(wakeTimer)
      handle?.dispose()
      handle = undefined
      watchers.delete(stop)
    }
    watchers.add(stop)
    const pump = async (): Promise<void> => {
      while (!stopped) {
        let delivered = false
        try {
          const remote = await ensureMounted()
          if (stopped) return
          handle = open(remote)
          for await (const result of handle) {
            if (stopped) break
            if (result.status === "ok") {
              delivered = true
              backoffMs = baseDelayMs
              onValue(result.value)
            } else {
              onError(result.error)
            }
          }
        } catch (error) {
          if (!stopped) onError(transportFailure(error))
        } finally {
          handle = undefined
        }
        if (stopped) return
        await new Promise<void>((resolve) => {
          wakeTimer = setTimeout(resolve, backoffMs)
        })
        wakeTimer = undefined
        if (!delivered) backoffMs = Math.min(backoffMs * 2, maxDelayMs)
      }
    }
    void pump()
    return stop
  }

  return {
    library: () => call((remote) => remote.library()),
    paper: (paperId) => call((remote) => remote.paper(paperId)),
    section: (paperId, sectionId) => call((remote) => remote.section(paperId, sectionId)),
    open: (input) => call((remote) => remote.open(input)),
    uploadPdf: (input) => call((remote) => remote.uploadPdf(input)),
    search: (query, limit) => call((remote) => remote.search(query, limit)),
    retryTranslation: (paperId) => call((remote) => remote.retryTranslation(paperId)),
    saveMemo: (paperId, baseRevision, memo) =>
      call((remote) => remote.saveMemo(paperId, baseRevision, memo)),
    updateTimer: (paperId, action) => call((remote) => remote.updateTimer(paperId, action)),
    exportMarkdown: (paperId) => call((remote) => remote.exportMarkdown(paperId)),
    audio: (paperId) => call((remote) => remote.audio(paperId)),
    generateAudio: (paperId) => call((remote) => remote.generateAudio(paperId)),
    cancelAudio: (paperId) => call((remote) => remote.cancelAudio(paperId)),
    audioClip: (paperId, sentenceId, lang) =>
      call((remote) => remote.audioClip(paperId, sentenceId, lang)),
    exportMp3: (paperId, order) => call((remote) => remote.exportMp3(paperId, order)),
    ttsHealth: () => call((remote) => remote.ttsHealth()),
    consultTarget: (paperId) => call((remote) => remote.consultTarget(paperId)),
    figureImage: (paperId, figureId) => call((remote) => remote.figureImage(paperId, figureId)),
    reextract: (paperId) => call((remote) => remote.reextract(paperId)),
    setConsultSession: (paperId, sessionId) =>
      call((remote) => remote.setConsultSession(paperId, sessionId)),
    watchAudio: (paperId, onDetail, onError) =>
      watch((remote) => remote.watchAudio(paperId), onDetail, onError),
    watchLibrary: (onSnapshot, onError) =>
      watch((remote) => remote.watchLibrary(), onSnapshot, onError),
    watchPaper: (paperId, onFrame, onError) =>
      watch((remote) => remote.watchPaper(paperId), onFrame, onError),
    dispose() {
      if (disposed) return
      disposed = true
      for (const stop of [...watchers]) stop()
      watchers.clear()
      const pending = unmount
      unmount = undefined
      void pending?.().catch(() => undefined)
    },
  }
}
