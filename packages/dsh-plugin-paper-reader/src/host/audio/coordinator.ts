import { createHash } from "node:crypto"
import { readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import type {
  AudioClip,
  AudioDetail,
  AudioLang,
  AudioOrder,
  AudioPlaylistEntry,
  AudioProgress,
  Mp3Export,
  TtsHealth,
} from "../../shared/audio"
import { entryMatchesOrder } from "../../shared/audio"
import type { PaperId, PaperReaderRecord, SentenceId } from "../../shared/model"
import type { PaperStore } from "../contract"
import { fail } from "../errors"
import { EventBus } from "../events"
import { assertSafeId, atomicWrite } from "../paths"
import { speechText } from "./speech-text"
import { type TtsPort, TtsUnavailableError } from "./tts-client"

interface ManifestClip {
  readonly key: string
  /** Script writer the clip was read from ("none" for the written text). */
  readonly script?: string
  /** Start of each sentence of the passage, in milliseconds. */
  readonly boundariesMs?: readonly number[]
  readonly file: string
  readonly durationMs: number
  readonly engine: string
  readonly voice: string
}

interface Manifest {
  readonly version: 1
  clips: Record<string, ManifestClip>
  failed: Record<string, { readonly key: string; readonly error: string }>
  /** Reading scripts by passage key (text hash): one spoken sentence per written one. */
  scripts: Record<string, readonly string[]>
}

/** Writes reading scripts for passages (a language model); absent when scripts are off. */
export interface ScriptPort {
  /** Identifies the script writer, so clips made with another one are remade. */
  readonly id: () => string
  write(
    inputs: readonly { id: string; lang: AudioLang; parts: readonly string[] }[],
    signal: AbortSignal,
  ): Promise<ReadonlyMap<string, readonly string[]>>
}

/** One clip to make: a passage of sentences in one language. `sentenceId` is the passage id. */
export interface Wanted {
  readonly sentenceId: SentenceId
  readonly sentenceIds: readonly SentenceId[]
  /** The spoken text of each sentence; `text` joins them. */
  readonly parts: readonly string[]
  readonly sectionId: string
  readonly lang: AudioLang
  readonly text: string
  readonly key: string
}

interface Job {
  readonly controller: AbortController
  phase: AudioLang | "script" | null
}

export interface AudioSettings {
  readonly batchSize: () => number
  readonly autoGenerate: () => boolean
  readonly gapMs: number
  /** Wait between attempts while the TTS server is down (it restarts and reloads its model). */
  readonly retryDelayMs?: number
  /** Attempts before generation stops with an error; about 15 minutes at the default delay. */
  readonly maxUnavailableRetries?: number
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true },
    )
  })
}

export interface AudioDeps {
  readonly store: Pick<PaperStore, "get" | "list" | "watchLibrary" | "nextExportPath">
  readonly root: string
  readonly tts: TtsPort
  readonly settings: AudioSettings
  readonly script?: ScriptPort
}

const slot = (sentenceId: string, lang: AudioLang): string => `${sentenceId}:${lang}`

function clipKey(lang: AudioLang, text: string): string {
  return createHash("sha256").update(`${lang}\u0000${text}`).digest("hex").slice(0, 32)
}

/** Longest passage read in one clip, in spoken characters (about 40 seconds each). */
/** Passages per script request. */
const SCRIPT_BATCH = 8

export const PASSAGE_LIMIT = { en: 600, ja: 280 } as const

/**
 * Everything the paper should say, in Ochiai order: passages of consecutive
 * sentences (split at figures, equations, captions and length limits), each in
 * English and then in Japanese.
 */
export function wantedClips(record: PaperReaderRecord): readonly Wanted[] {
  const wanted: Wanted[] = []
  for (const section of record.sections) {
    if (section.bucket === "references") continue
    let group: { id: string; role: string; en: string | null; ja: string | null }[] = []
    const flush = (): void => {
      if (group.length === 0) return
      const passageId = `p-${group[0]?.id}`
      for (const lang of ["en", "ja"] as const) {
        const spoken = group.flatMap((sentence) => {
          const text = speechText(lang === "en" ? sentence.en : sentence.ja, lang)
          return text === null ? [] : [{ id: sentence.id, text }]
        })
        if (spoken.length === 0) continue
        const parts = spoken.map((part) => part.text)
        const text = parts.join(lang === "en" ? " " : "")
        wanted.push({
          sentenceId: passageId,
          sentenceIds: spoken.map((part) => part.id),
          parts,
          sectionId: section.id,
          lang,
          text,
          key: clipKey(lang, text),
        })
      }
      group = []
    }
    const length = (lang: "en" | "ja"): number =>
      group.reduce((sum, sentence) => sum + (sentence[lang]?.length ?? 0), 0)
    for (const block of section.blocks) {
      if (block.kind !== "sentence") {
        flush()
        continue
      }
      const last = group[group.length - 1]
      if (
        last !== undefined &&
        (last.role !== block.role ||
          length("en") + block.en.length > PASSAGE_LIMIT.en ||
          length("ja") + (block.ja?.length ?? 0) > PASSAGE_LIMIT.ja)
      ) {
        flush()
      }
      group.push({ id: block.id, role: block.role, en: block.en, ja: block.ja })
    }
    flush()
  }
  return wanted
}

/** Start of each sentence: the server's measured boundaries, else shares of the spoken length. */
export function sentenceTimings(
  parts: readonly string[],
  durationMs: number,
  boundaries?: readonly number[],
): number[] {
  if (boundaries !== undefined && boundaries.length === parts.length) return [...boundaries]
  const weights = parts.map((part) => part.length + 4)
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  let start = 0
  return weights.map((weight) => {
    const at = Math.round((start / total) * durationMs)
    start += weight
    return at
  })
}

/** Both languages are spoken by one loaded model, so mixing them costs nothing. */
export function sharesWorker(health: TtsHealth): boolean {
  const en = health.engines.en?.worker
  return en !== undefined && en === health.engines.ja?.worker
}

/**
 * Synthesis requests in the order they are made. With one shared model the
 * paper is generated in reading order, each group of sentences in English and
 * then Japanese, so both languages become playable from the start. Otherwise
 * every English clip comes first and then every Japanese clip, so the server
 * swaps its large models only once.
 */
export function planBatches(
  todo: readonly Wanted[],
  size: number,
  interleave: boolean,
): Wanted[][] {
  const batches: Wanted[][] = []
  const chunk = (items: readonly Wanted[]): void => {
    for (let start = 0; start < items.length; start += size)
      batches.push(items.slice(start, start + size))
  }
  if (!interleave) {
    chunk(todo.filter((wanted) => wanted.lang === "en"))
    chunk(todo.filter((wanted) => wanted.lang === "ja"))
    return batches
  }
  const sentences = [...new Set(todo.map((wanted) => wanted.sentenceId))]
  for (let start = 0; start < sentences.length; start += size) {
    const ids = new Set(sentences.slice(start, start + size))
    for (const lang of ["en", "ja"] as const) {
      const group = todo.filter((wanted) => wanted.lang === lang && ids.has(wanted.sentenceId))
      if (group.length > 0) batches.push(group)
    }
  }
  return batches
}

/**
 * Pre-generates one audio clip per sentence and language through the local TTS
 * server, caches them under `.paper-reader/audio/<paperId>/`, and serves them to
 * the panel. One paper is generated at a time (the GPU is shared): all English
 * clips first, then all Japanese clips, so the server swaps engines rarely.
 */
export class AudioCoordinator {
  readonly #deps: AudioDeps
  readonly #manifests = new Map<string, Promise<Manifest>>()
  readonly #jobs = new Map<string, Job>()
  readonly #errors = new Map<string, string>()
  readonly #queue: PaperId[] = []
  readonly #events = new EventBus<{ changed: PaperId }>()
  readonly #translationStatus = new Map<string, string>()
  /** Current engine/voice per language from the last health check; a clip of another engine is stale. */
  readonly #engines = new Map<AudioLang, string>()
  readonly #scriptProgress = new Map<string, number>()
  #pumping = false
  #disposed = false
  readonly #unwatch: () => void

  constructor(deps: AudioDeps) {
    this.#deps = deps
    for (const record of deps.store.list()) {
      this.#translationStatus.set(record.summary.id, record.translation.status)
    }
    this.#unwatch = deps.store.watchLibrary(() => this.#onLibraryChanged())
    void this.health().catch(() => undefined)
  }

  /** After a restart, continue papers whose translation is done but whose audio is not. */
  async resume(): Promise<void> {
    if (!this.#deps.settings.autoGenerate()) return
    for (const record of this.#deps.store.list()) {
      if (record.translation.status !== "complete") continue
      const progress = (await this.detail(record.summary.id)).progress
      if (progress.ready > 0 && progress.ready < progress.total)
        await this.generate(record.summary.id)
    }
  }

  dispose(): void {
    this.#disposed = true
    this.#unwatch()
    this.#queue.length = 0
    for (const job of this.#jobs.values()) job.controller.abort()
  }

  watch(paperId: PaperId, listener: () => void): () => void {
    return this.#events.on("changed", (changed) => {
      if (changed === paperId) listener()
    })
  }

  async health(): Promise<TtsHealth> {
    const health = await this.#deps.tts.health()
    for (const lang of ["en", "ja"] as const) {
      const engine = health.engines[lang]
      if (health.ok && engine !== null) this.#engines.set(lang, `${engine.id}/${engine.voice}`)
    }
    return health
  }

  #valid(clip: ManifestClip | undefined, wanted: Wanted): clip is ManifestClip {
    if (clip === undefined || clip.key !== wanted.key) return false
    if ((clip.script ?? "none") !== this.#scriptId()) return false
    const engine = this.#engines.get(wanted.lang)
    return engine === undefined || engine === `${clip.engine}/${clip.voice}`
  }

  #scriptId(): string {
    return this.#deps.script?.id() ?? "none"
  }

  /** What is spoken for a passage: its reading script, or the written sentences. */
  #spoken(manifest: Manifest, wanted: Wanted): readonly string[] {
    if (this.#scriptId() === "none") return wanted.parts
    const script = manifest.scripts[wanted.key]
    return script !== undefined && script.length === wanted.parts.length ? script : wanted.parts
  }

  /** Have the script writer prepare every passage still without a script, a few at a time. */
  async #writeScripts(
    paperId: PaperId,
    job: Job,
    manifest: Manifest,
    todo: readonly Wanted[],
  ): Promise<void> {
    const writer = this.#deps.script
    if (writer === undefined || this.#scriptId() === "none") return
    const missing = todo.filter((wanted) => manifest.scripts[wanted.key] === undefined)
    if (missing.length === 0) return
    job.phase = "script"
    this.#emit(paperId)
    const signal = job.controller.signal
    for (let start = 0; start < missing.length; start += SCRIPT_BATCH) {
      if (signal.aborted || this.#disposed) return
      const chunk = missing.slice(start, start + SCRIPT_BATCH)
      let written: ReadonlyMap<string, readonly string[]> = new Map()
      try {
        written = await writer.write(
          chunk.map((wanted) => ({ id: wanted.key, lang: wanted.lang, parts: wanted.parts })),
          signal,
        )
      } catch {
        if (signal.aborted) return
        // A failed batch is read from the written text rather than holding the audio back.
      }
      for (const wanted of chunk)
        manifest.scripts[wanted.key] = written.get(wanted.key) ?? wanted.parts
      await this.#saveManifest(paperId, manifest)
      this.#scriptProgress.set(
        paperId,
        Math.min(missing.length, start + chunk.length) / missing.length,
      )
      this.#emit(paperId)
    }
    this.#scriptProgress.delete(paperId)
  }

  #dir(paperId: PaperId): string {
    return join(this.#deps.root, ".paper-reader", "audio", assertSafeId(paperId))
  }

  #manifest(paperId: PaperId): Promise<Manifest> {
    // Cache the promise, not the value: concurrent first reads must share one object.
    let pending = this.#manifests.get(paperId)
    if (pending === undefined) {
      pending = readFile(join(this.#dir(paperId), "manifest.json"), "utf8").then(
        (text): Manifest => {
          const parsed = JSON.parse(text)
          return parsed?.version === 1
            ? {
                version: 1,
                clips: parsed.clips ?? {},
                failed: parsed.failed ?? {},
                scripts: parsed.scripts ?? {},
              }
            : { version: 1, clips: {}, failed: {}, scripts: {} }
        },
        (): Manifest => ({ version: 1, clips: {}, failed: {}, scripts: {} }),
      )
      this.#manifests.set(paperId, pending)
    }
    return pending
  }

  async #saveManifest(paperId: PaperId, manifest: Manifest): Promise<void> {
    await atomicWrite(join(this.#dir(paperId), "manifest.json"), `${JSON.stringify(manifest)}\n`)
  }

  #record(paperId: PaperId): PaperReaderRecord {
    const record = this.#deps.store.get(paperId)
    if (record === undefined) fail("paper_not_found", "The paper is not in the library.")
    return record
  }

  async detail(paperId: PaperId): Promise<AudioDetail> {
    const record = this.#record(paperId)
    const manifest = await this.#manifest(paperId)
    const scriptShare = this.#scriptProgress.get(paperId)
    const playlist: AudioPlaylistEntry[] = wantedClips(record).map((wanted) => {
      const clip = manifest.clips[slot(wanted.sentenceId, wanted.lang)]
      const failed = manifest.failed[slot(wanted.sentenceId, wanted.lang)]
      const ready = this.#valid(clip, wanted)
      return {
        sentenceId: wanted.sentenceId,
        sentenceIds: wanted.sentenceIds,
        timings: ready ? sentenceTimings(wanted.parts, clip.durationMs, clip.boundariesMs) : null,
        sectionId: wanted.sectionId,
        lang: wanted.lang,
        ready,
        durationMs: ready ? clip.durationMs : null,
        error: !ready && failed?.key === wanted.key ? failed.error : null,
      }
    })
    const ready = playlist.filter((entry) => entry.ready).length
    const failed = playlist.filter((entry) => entry.error !== null).length
    const job = this.#jobs.get(paperId)
    const error = this.#errors.get(paperId) ?? null
    const status: AudioProgress["status"] =
      job !== undefined
        ? "running"
        : this.#queue.includes(paperId)
          ? "queued"
          : error !== null
            ? "error"
            : playlist.length > 0 && ready === playlist.length
              ? "complete"
              : ready > 0 || failed > 0
                ? "partial"
                : "idle"
    let mp3Path: string | null = null
    if (record.summary.markdownPath !== null)
      mp3Path = record.summary.markdownPath.replace(/\.md$/u, ".mp3")
    return {
      paperId,
      progress: {
        status,
        total: playlist.length,
        ready,
        failed,
        phase: job?.phase ?? null,
        ...(scriptShare === undefined ? {} : { scriptProgress: scriptShare }),
        error,
        mp3Path,
      },
      playlist,
    }
  }

  /** Queue generation of every missing clip. Failed clips are retried. */
  async generate(paperId: PaperId): Promise<AudioProgress> {
    this.#record(paperId)
    this.#errors.delete(paperId)
    if (!this.#jobs.has(paperId) && !this.#queue.includes(paperId)) this.#queue.push(paperId)
    this.#emit(paperId)
    void this.#pump()
    return (await this.detail(paperId)).progress
  }

  /** Drop a paper's audio (its text changed entirely). */
  async forget(paperId: PaperId): Promise<void> {
    this.cancel(paperId)
    this.#manifests.delete(paperId)
    this.#errors.delete(paperId)
    await rm(this.#dir(paperId), { recursive: true, force: true })
    this.#emit(paperId)
  }

  cancel(paperId: PaperId): void {
    const index = this.#queue.indexOf(paperId)
    if (index >= 0) this.#queue.splice(index, 1)
    this.#jobs.get(paperId)?.controller.abort()
    this.#emit(paperId)
  }

  async clip(paperId: PaperId, sentenceId: SentenceId, lang: AudioLang): Promise<AudioClip> {
    this.#record(paperId)
    const manifest = await this.#manifest(paperId)
    const clip = manifest.clips[slot(sentenceId, lang)]
    if (clip === undefined) fail("audio_not_ready", "This sentence has no audio yet.")
    try {
      const data = await readFile(join(this.#dir(paperId), clip.file))
      return { mime: "audio/ogg", dataBase64: data.toString("base64"), durationMs: clip.durationMs }
    } catch {
      fail(
        "audio_not_ready",
        "The audio file of this sentence is missing; generate the audio again.",
      )
    }
  }

  async exportMp3(paperId: PaperId, order: AudioOrder): Promise<Mp3Export> {
    const record = this.#record(paperId)
    const detail = await this.detail(paperId)
    const manifest = await this.#manifest(paperId)
    const entries = detail.playlist.filter((entry) => entryMatchesOrder(entry, order))
    const inputs = entries.flatMap((entry) => {
      const clip = entry.ready ? manifest.clips[slot(entry.sentenceId, entry.lang)] : undefined
      return clip === undefined ? [] : [join(this.#dir(paperId), clip.file)]
    })
    if (inputs.length === 0)
      fail("audio_not_ready", "No audio has been generated for this paper yet.")
    const markdownPath = await this.#deps.store.nextExportPath(record)
    const suffix = order === "bilingual" ? "" : order === "english" ? ".en" : ".ja"
    const path = markdownPath.replace(/\.md$/u, `${suffix}.mp3`)
    try {
      const { durationMs } = await this.#deps.tts.concat(inputs, path, this.#deps.settings.gapMs)
      return { path, durationMs, clips: inputs.length, missing: entries.length - inputs.length }
    } catch (error) {
      fail(
        "tts_unavailable",
        `Could not write the MP3: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  #emit(paperId: PaperId): void {
    this.#events.emit("changed", paperId)
  }

  #onLibraryChanged(): void {
    for (const record of this.#deps.store.list()) {
      const id = record.summary.id
      const previous = this.#translationStatus.get(id)
      const current = record.translation.status
      this.#translationStatus.set(id, current)
      if (previous === current) continue
      this.#emit(id)
      if (current === "complete" && this.#deps.settings.autoGenerate() && !this.#disposed) {
        void this.generate(id).catch(() => undefined)
      }
    }
  }

  async #pump(): Promise<void> {
    if (this.#pumping) return
    this.#pumping = true
    try {
      while (!this.#disposed && this.#queue.length > 0) {
        const paperId = this.#queue.shift()
        if (paperId === undefined) break
        const job: Job = { controller: new AbortController(), phase: null }
        this.#jobs.set(paperId, job)
        this.#emit(paperId)
        try {
          await this.#run(paperId, job)
        } catch (error) {
          if (!job.controller.signal.aborted) {
            this.#errors.set(paperId, error instanceof Error ? error.message : String(error))
          }
        } finally {
          this.#jobs.delete(paperId)
          this.#emit(paperId)
        }
      }
    } finally {
      this.#pumping = false
    }
  }

  async #run(paperId: PaperId, job: Job): Promise<void> {
    const signal = job.controller.signal
    const delay = this.#deps.settings.retryDelayMs ?? 30_000
    const maxRetries = this.#deps.settings.maxUnavailableRetries ?? 30
    let unavailable = 0
    // The server may be restarting after a crash: wait for it instead of giving up at once.
    const waitForServer = async (error: unknown): Promise<void> => {
      unavailable++
      if (unavailable > maxRetries) throw error
      this.#errors.set(
        paperId,
        `${error instanceof Error ? error.message : String(error)} (retrying ${unavailable}/${maxRetries})`,
      )
      this.#emit(paperId)
      await sleep(delay, signal)
    }
    let health = await this.health()
    while (!health.ok) {
      await waitForServer(
        new TtsUnavailableError(health.error ?? `The TTS server at ${health.url} is not ready.`),
      )
      if (signal.aborted || this.#disposed) return
      health = await this.health()
    }
    this.#errors.delete(paperId)
    const size = Math.max(1, this.#deps.settings.batchSize())
    const record = this.#deps.store.get(paperId)
    if (record === undefined) return
    const manifest = await this.#manifest(paperId)
    const todo = wantedClips(record).filter(
      (wanted) => !this.#valid(manifest.clips[slot(wanted.sentenceId, wanted.lang)], wanted),
    )
    await this.#writeScripts(paperId, job, manifest, todo)
    if (signal.aborted || this.#disposed) return
    for (const batch of planBatches(todo, size, sharesWorker(health))) {
      {
        const lang = batch[0]?.lang
        if (lang === undefined) continue
        if (signal.aborted || this.#disposed) return
        if (job.phase !== lang) {
          job.phase = lang
          this.#emit(paperId)
        }
        let results: Awaited<ReturnType<TtsPort["synthesize"]>>
        try {
          for (;;) {
            try {
              results = await this.#deps.tts.synthesize(
                lang,
                batch.map((wanted) => {
                  const parts = this.#spoken(manifest, wanted)
                  return {
                    id: wanted.sentenceId,
                    text: parts.join(wanted.lang === "en" ? " " : ""),
                    parts,
                  }
                }),
                signal,
              )
              break
            } catch (error) {
              if (signal.aborted || !(error instanceof TtsUnavailableError)) throw error
              await waitForServer(error)
              if (signal.aborted || this.#disposed) return
            }
          }
          if (unavailable > 0) {
            unavailable = 0
            this.#errors.delete(paperId)
          }
        } catch (error) {
          if (signal.aborted) return
          if (error instanceof TtsUnavailableError) throw error
          for (const wanted of batch) {
            manifest.failed[slot(wanted.sentenceId, lang)] = {
              key: wanted.key,
              error: error instanceof Error ? error.message : String(error),
            }
          }
          await this.#saveManifest(paperId, manifest)
          this.#emit(paperId)
          continue
        }
        for (const wanted of batch) {
          const result = results.find((candidate) => candidate.id === wanted.sentenceId)
          const name = slot(wanted.sentenceId, lang)
          if (result === undefined || !result.ok) {
            manifest.failed[name] = {
              key: wanted.key,
              error: result?.ok === false ? result.error : "No result.",
            }
            continue
          }
          const file = `${wanted.key}.ogg`
          await atomicWrite(join(this.#dir(paperId), file), result.audio)
          manifest.clips[name] = {
            key: wanted.key,
            file,
            durationMs: result.durationMs,
            engine: result.engine,
            voice: result.voice,
            script: this.#scriptId(),
            ...(result.boundariesMs === undefined ? {} : { boundariesMs: result.boundariesMs }),
          }
          delete manifest.failed[name]
        }
        await this.#saveManifest(paperId, manifest)
        this.#emit(paperId)
      }
    }
  }
}
