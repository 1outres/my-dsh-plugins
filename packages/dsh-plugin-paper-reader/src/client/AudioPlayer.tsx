import { useCallback, useEffect, useRef, useState } from "react"
import type { AudioDetail, AudioPlaylistEntry } from "../shared/audio"
import type { PaperId } from "../shared/model"
import type { PaperReaderBridge } from "./bridge"
import {
  clipBlob,
  entryKey,
  type PlayerPosition,
  type PlayPoint,
  playable,
  pointFromSentence,
  readSpeed,
  SPEEDS,
  sentenceAt,
  startOf,
  step,
  writeSpeed,
} from "./state/player"
import type { SentenceViewMode } from "./state/preferences"
import { browserStorage } from "./state/store"
import type { Translate } from "./types"

export interface PlayRequest {
  readonly sentenceId: string
  readonly seq: number
}

const CACHE_LIMIT = 48

function statusText(detail: AudioDetail | null, t: Translate): string {
  if (detail === null) return t("audioNone")
  const { progress } = detail
  switch (progress.status) {
    case "running":
      if (progress.error !== null) return t("audioWaitingServer", { message: progress.error })
      if (progress.phase === "script") {
        return t("audioScripting", { percent: Math.round((progress.scriptProgress ?? 0) * 100) })
      }
      return t("audioRunning", {
        phase: progress.phase === "ja" ? t("audioJapanese") : t("audioEnglish"),
      })
    case "queued":
      return t("audioQueued")
    case "complete":
      return t("audioComplete")
    case "error":
      return t("audioError", { message: progress.error ?? "" })
    default:
      return progress.ready > 0
        ? t("audioProgress", { ready: progress.ready, total: progress.total })
        : t("audioNone")
  }
}

export function AudioPlayer(props: {
  readonly bridge: PaperReaderBridge
  readonly paperId: PaperId
  readonly view: SentenceViewMode
  readonly request: PlayRequest | null
  readonly onPosition: (position: PlayerPosition | null) => void
  readonly onNotice: (kind: "success" | "error", text: string) => void
  readonly t: Translate
}) {
  const { bridge, paperId, view, t, onPosition, onNotice } = props
  const [detail, setDetail] = useState<AudioDetail | null>(null)
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState<string | null>(null)
  const [sentence, setSentence] = useState(0)
  const loadedKey = useRef<string | null>(null)
  const [speed, setSpeed] = useState(() => readSpeed(browserStorage()))
  const [busy, setBusy] = useState<"generate" | "mp3" | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const cache = useRef(new Map<string, string>())
  const state = useRef({ detail, view, current, speed, playing, sentence })
  state.current = { detail, view, current, speed, playing, sentence }

  useEffect(
    () =>
      bridge.watchAudio(
        paperId,
        (next) => setDetail(next),
        () => undefined,
      ),
    [bridge, paperId],
  )

  const clipUrl = useCallback(
    async (entry: AudioPlaylistEntry): Promise<string> => {
      const key = entryKey(entry)
      const cached = cache.current.get(key)
      if (cached !== undefined) return cached
      const result = await bridge.audioClip(paperId, entry.sentenceId, entry.lang)
      if (result.status === "error") throw new Error(result.error.message)
      const url = URL.createObjectURL(clipBlob(result.value.dataBase64, result.value.mime))
      cache.current.set(key, url)
      while (cache.current.size > CACHE_LIMIT) {
        const [oldest, oldUrl] = cache.current.entries().next().value as [string, string]
        cache.current.delete(oldest)
        URL.revokeObjectURL(oldUrl)
      }
      return url
    },
    [bridge, paperId],
  )

  const stop = useCallback(() => {
    audioRef.current?.pause()
    setPlaying(false)
  }, [])

  const report = useCallback(
    (entry: AudioPlaylistEntry, sentenceIndex: number): void => {
      setSentence(sentenceIndex)
      onPosition({
        sentenceId: entry.sentenceIds[sentenceIndex] ?? entry.sentenceIds[0] ?? entry.sentenceId,
        sectionId: entry.sectionId,
        lang: entry.lang,
      })
    },
    [onPosition],
  )

  const playPoint = useCallback(
    async (point: PlayPoint | null): Promise<void> => {
      const list = playable(state.current.detail, state.current.view)
      const entry = point === null ? undefined : list[point.index]
      if (point === null || entry === undefined) {
        stop()
        return
      }
      const audio = audioRef.current ?? new Audio()
      audioRef.current = audio
      setCurrent(entryKey(entry))
      setPlaying(true)
      report(entry, point.sentenceIndex)
      try {
        if (loadedKey.current !== entryKey(entry)) {
          audio.src = await clipUrl(entry)
          loadedKey.current = entryKey(entry)
        }
        audio.currentTime = startOf(entry, point.sentenceIndex) / 1000
        audio.playbackRate = state.current.speed
        await audio.play()
        const next = list[point.index + 1]
        if (next !== undefined) void clipUrl(next).catch(() => undefined)
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return
        setPlaying(false)
        onNotice(
          "error",
          t("audioClipFailed", { message: error instanceof Error ? error.message : String(error) }),
        )
      }
    },
    [clipUrl, onNotice, report, stop, t],
  )

  const currentIndex = (): number => {
    const list = playable(state.current.detail, state.current.view)
    return state.current.current === null
      ? -1
      : list.findIndex((entry) => entryKey(entry) === state.current.current)
  }

  useEffect(() => {
    const audio = audioRef.current ?? new Audio()
    audioRef.current = audio
    const ended = (): void => {
      void playPoint({ index: currentIndex() + 1, sentenceIndex: 0 })
    }
    // Follow the sentence being read inside the passage.
    const moved = (): void => {
      const list = playable(state.current.detail, state.current.view)
      const entry = list[currentIndex()]
      if (entry === undefined || loadedKey.current !== entryKey(entry)) return
      const at = sentenceAt(entry, audio.currentTime * 1000)
      if (at !== state.current.sentence) report(entry, at)
    }
    audio.addEventListener("ended", ended)
    audio.addEventListener("timeupdate", moved)
    return () => {
      audio.removeEventListener("ended", ended)
      audio.removeEventListener("timeupdate", moved)
    }
  })

  useEffect(
    () => () => {
      audioRef.current?.pause()
      for (const url of cache.current.values()) URL.revokeObjectURL(url)
      cache.current.clear()
      onPosition(null)
    },
    [onPosition],
  )

  useEffect(() => {
    if (props.request === null) return
    const point = pointFromSentence(
      state.current.detail,
      state.current.view,
      props.request.sentenceId,
    )
    if (point === null) onNotice("error", t("audioNothingReady"))
    else void playPoint(point)
  }, [props.request, playPoint, onNotice, t])

  const list = playable(detail, view)
  const index = current === null ? -1 : list.findIndex((entry) => entryKey(entry) === current)

  const toggle = (): void => {
    if (playing) {
      stop()
      return
    }
    const audio = audioRef.current
    if (index >= 0 && audio !== null && audio.src !== "" && !audio.ended) {
      audio.playbackRate = speed
      setPlaying(true)
      void audio.play().catch(() => setPlaying(false))
      return
    }
    void playPoint({ index: Math.max(index, 0), sentenceIndex: index >= 0 ? sentence : 0 })
  }

  const changeSpeed = (value: number): void => {
    setSpeed(value)
    writeSpeed(browserStorage(), value)
    if (audioRef.current !== null) audioRef.current.playbackRate = value
  }

  const generate = async (): Promise<void> => {
    setBusy("generate")
    const result =
      detail?.progress.status === "running" || detail?.progress.status === "queued"
        ? await bridge.cancelAudio(paperId)
        : await bridge.generateAudio(paperId)
    setBusy(null)
    if (result.status === "error")
      onNotice("error", t("audioError", { message: result.error.message }))
  }

  const exportMp3 = async (): Promise<void> => {
    setBusy("mp3")
    const result = await bridge.exportMp3(paperId, view)
    setBusy(null)
    onNotice(
      result.status === "ok" ? "success" : "error",
      result.status === "ok"
        ? t("audioExportedMp3", { path: result.value.path })
        : t("audioExportMp3Failed", { message: result.error.message }),
    )
  }

  const progress = detail?.progress
  const running = progress?.status === "running" || progress?.status === "queued"
  const missing = progress !== undefined && progress.ready < progress.total
  return (
    <section
      className="pr-player"
      aria-label={t("audioPlayer")}
      data-status={progress?.status ?? "idle"}
    >
      <div className="pr-player-controls">
        <button
          type="button"
          className="pr-icon-button"
          aria-label={t("audioPrevious")}
          title={t("audioPrevious")}
          disabled={index < 0 || step(list, { index, sentenceIndex: sentence }, -1) === null}
          onClick={() => void playPoint(step(list, { index, sentenceIndex: sentence }, -1))}
        >
          ⏮
        </button>
        <button
          type="button"
          className="pr-icon-button"
          aria-label={playing ? t("audioPause") : t("audioPlay")}
          title={
            list.length === 0 ? t("audioNothingReady") : playing ? t("audioPause") : t("audioPlay")
          }
          disabled={list.length === 0}
          onClick={toggle}
        >
          {playing ? "⏸" : "▶"}
        </button>
        <button
          type="button"
          className="pr-icon-button"
          aria-label={t("audioNext")}
          title={t("audioNext")}
          disabled={index < 0 || step(list, { index, sentenceIndex: sentence }, 1) === null}
          onClick={() => void playPoint(step(list, { index, sentenceIndex: sentence }, 1))}
        >
          ⏭
        </button>
        <label className="pr-player-speed">
          <span className="pr-visually-hidden">{t("audioSpeed")}</span>
          <select
            value={speed}
            onChange={(event) => changeSpeed(Number(event.target.value))}
            title={t("audioSpeed")}
          >
            {SPEEDS.map((value) => (
              <option key={value} value={value}>
                {value}×
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="pr-player-status">
        <span>{statusText(detail, t)}</span>
        {progress !== undefined && progress.total > 0 && (
          <>
            <span className="pr-muted">
              {t("audioProgress", { ready: progress.ready, total: progress.total })}
            </span>
            <progress
              className="pr-progress"
              max={Math.max(1, progress.total)}
              value={progress.ready}
            />
          </>
        )}
        {progress !== undefined && progress.failed > 0 && (
          <span className="pr-muted">{t("audioFailedClips", { count: progress.failed })}</span>
        )}
      </div>
      <div className="pr-player-actions">
        {(running || missing || progress?.status === "error") && (
          <button
            type="button"
            className="pr-secondary"
            disabled={busy !== null}
            onClick={() => void generate()}
          >
            {running
              ? t("audioCancel")
              : progress !== undefined && progress.ready > 0
                ? t("audioGenerateMissing")
                : t("audioGenerate")}
          </button>
        )}
        <button
          type="button"
          className="pr-secondary"
          disabled={busy !== null || list.length === 0}
          onClick={() => void exportMp3()}
        >
          {busy === "mp3" ? t("audioExportingMp3") : t("audioExportMp3")}
        </button>
      </div>
    </section>
  )
}
