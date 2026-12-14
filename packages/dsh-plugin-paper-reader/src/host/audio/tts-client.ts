import type { AudioLang, TtsEngineInfo, TtsHealth } from "../../shared/audio"

export interface SynthesisRequestItem {
  readonly id: string
  readonly text: string
  /** Sentences that make up `text`, so the server can report where each begins. */
  readonly parts?: readonly string[]
}

export type SynthesisResultItem =
  | {
      readonly id: string
      readonly ok: true
      readonly audio: Uint8Array
      readonly durationMs: number
      readonly engine: string
      readonly voice: string
      /** Start of each part in milliseconds, when parts were sent. */
      readonly boundariesMs?: readonly number[]
    }
  | { readonly id: string; readonly ok: false; readonly error: string }

export interface TtsPort {
  health(): Promise<TtsHealth>
  synthesize(
    lang: AudioLang,
    items: readonly SynthesisRequestItem[],
    signal?: AbortSignal,
  ): Promise<readonly SynthesisResultItem[]>
  concat(inputs: readonly string[], output: string, gapMs: number): Promise<{ durationMs: number }>
  /** Free the server's GPU memory; the next synthesis loads the model again. */
  unload?(): Promise<void>
}

export class TtsUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "TtsUnavailableError"
  }
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>

function engineInfo(value: unknown): TtsEngineInfo | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as Record<string, unknown>
  return typeof record.id === "string"
    ? {
        id: record.id,
        voice: typeof record.voice === "string" ? record.voice : "default",
        loaded: record.loaded === true,
        ...(typeof record.worker === "string" ? { worker: record.worker } : {}),
      }
    : null
}

/** HTTP client of the local paper-tts server (see the package README). */
export class HttpTtsClient implements TtsPort {
  readonly #url: () => string
  readonly #timeoutMs: () => number
  readonly #fetch: FetchLike

  constructor(url: () => string, timeoutMs: () => number, fetchImpl: FetchLike = fetch) {
    this.#url = url
    this.#timeoutMs = timeoutMs
    this.#fetch = fetchImpl
  }

  async #post(path: string, body: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const timeout = AbortSignal.timeout(this.#timeoutMs())
    let response: Response
    try {
      response = await this.#fetch(`${this.#url().replace(/\/+$/u, "")}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
      })
    } catch (error) {
      if (signal?.aborted === true) throw error
      throw new TtsUnavailableError(
        `The TTS server at ${this.#url()} did not answer: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    const parsed = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (!response.ok) {
      const message = typeof parsed.error === "string" ? parsed.error : `HTTP ${response.status}`
      if (response.status === 503) throw new TtsUnavailableError(message)
      throw new Error(message)
    }
    return parsed
  }

  async health(): Promise<TtsHealth> {
    const url = this.#url()
    try {
      const response = await this.#fetch(`${url.replace(/\/+$/u, "")}/health`, {
        method: "GET",
        signal: AbortSignal.timeout(5000),
      })
      const body = (await response.json()) as Record<string, unknown>
      const engines = (body.engines ?? {}) as Record<string, unknown>
      return {
        ok: response.ok && body.ok === true,
        url,
        engines: { en: engineInfo(engines.en), ja: engineInfo(engines.ja) },
        error: response.ok ? null : String(body.error ?? `HTTP ${response.status}`),
      }
    } catch (error) {
      return {
        ok: false,
        url,
        engines: { en: null, ja: null },
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  async synthesize(
    lang: AudioLang,
    items: readonly SynthesisRequestItem[],
    signal?: AbortSignal,
  ): Promise<readonly SynthesisResultItem[]> {
    const body = await this.#post(
      "/synthesize",
      { items: items.map((item) => ({ ...item, lang })), format: "ogg" },
      signal,
    )
    const results = Array.isArray(body.items) ? (body.items as Record<string, unknown>[]) : []
    return items.map((item): SynthesisResultItem => {
      const result = results.find((candidate) => candidate.id === item.id)
      if (result === undefined)
        return { id: item.id, ok: false, error: "No result for this sentence." }
      if (result.ok !== true || typeof result.audio_base64 !== "string") {
        return { id: item.id, ok: false, error: String(result.error ?? "Synthesis failed.") }
      }
      return {
        id: item.id,
        ok: true,
        audio: Buffer.from(result.audio_base64, "base64"),
        durationMs: Number(result.duration_ms ?? 0),
        engine: String(result.engine ?? "unknown"),
        voice: String(result.voice ?? "default"),
        ...(Array.isArray(result.boundaries_ms)
          ? { boundariesMs: (result.boundaries_ms as unknown[]).map(Number) }
          : {}),
      }
    })
  }

  async unload(): Promise<void> {
    await this.#post("/unload", {})
  }

  async concat(
    inputs: readonly string[],
    output: string,
    gapMs: number,
  ): Promise<{ durationMs: number }> {
    const body = await this.#post("/concat", { inputs, output, gap_ms: gapMs })
    return { durationMs: Number(body.duration_ms ?? 0) }
  }
}
