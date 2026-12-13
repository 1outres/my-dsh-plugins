import { useEffect, useState } from "react"
import type { PaperId, PaperTimer, TimerAction, TimerWatchFrame } from "../shared/model"
import type { PaperReaderBridge } from "./bridge"
import { useStore } from "./hooks"
import { requestNotificationPermission } from "./notifications"
import { type ClockStore, formatTimer, remainingTimerMs } from "./state/clock"
import type { Translate } from "./types"

export const TIMER_EXTEND_MINUTES = 10

export function timerStatusKey(status: PaperTimer["status"]): string {
  switch (status) {
    case "idle":
      return "timerIdle"
    case "running":
      return "timerRunning"
    case "paused":
      return "timerPaused"
    case "expired":
      return "timerExpired"
  }
}

export interface TimerActionOptions {
  readonly bridge: Pick<PaperReaderBridge, "updateTimer">
  readonly paperId: PaperId
  readonly onFrame: (frame: TimerWatchFrame) => void
  readonly onError: (message: string) => void
  readonly onBusy?: (busy: boolean) => void
  readonly requestPermission?: () => unknown
}

/** Timer buttons send Host actions only; the Host owns every timestamp and deadline. */
export function createTimerActions(options: TimerActionOptions) {
  const run = async (action: TimerAction): Promise<void> => {
    options.onBusy?.(true)
    const result = await options.bridge.updateTimer(options.paperId, action)
    options.onBusy?.(false)
    if (result.status === "ok") options.onFrame(result.value)
    else options.onError(result.error.message)
  }
  return {
    start(): Promise<void> {
      void (options.requestPermission ?? requestNotificationPermission)()
      return run({ kind: "start" })
    },
    pause: () => run({ kind: "pause" }),
    reset: () => run({ kind: "reset" }),
    extend: (minutes = TIMER_EXTEND_MINUTES) => run({ kind: "extend", minutes }),
    setDuration(minutes: number): Promise<void> {
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) return Promise.resolve()
      return run({ kind: "setDuration", minutes: Math.round(minutes) })
    },
  }
}

export function TimerView(props: {
  readonly paperId: PaperId
  readonly timer: PaperTimer
  readonly clock: ClockStore
  readonly bridge: PaperReaderBridge
  readonly onFrame: (frame: TimerWatchFrame) => void
  readonly onError: (message: string) => void
  readonly onOpenMemo: () => void
  readonly t: Translate
}) {
  const { timer, t } = props
  const [minutes, setMinutes] = useState(String(Math.round(timer.durationMs / 60000)))
  const [dismissedSeq, setDismissedSeq] = useState(-1)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setMinutes(String(Math.round(timer.durationMs / 60000)))
  }, [timer.durationMs])
  const actions = createTimerActions({
    bridge: props.bridge,
    paperId: props.paperId,
    onFrame: props.onFrame,
    onError: props.onError,
    onBusy: setBusy,
  })
  const clock = useStore(props.clock)
  const remaining = remainingTimerMs(timer, clock)
  return (
    <section className="pr-timer" aria-label={t("timer")} data-status={timer.status}>
      <div className="pr-timer-row">
        <strong className="pr-countdown" role="timer" aria-live="off">
          {formatTimer(remaining)}
        </strong>
        <span className="pr-muted">{t(timerStatusKey(timer.status))}</span>
        {timer.status === "running" ? (
          <button
            type="button"
            className="pr-secondary"
            disabled={busy}
            onClick={() => void actions.pause()}
          >
            {t("timerPause")}
          </button>
        ) : (
          <button
            type="button"
            className="pr-primary"
            disabled={busy || timer.status === "expired"}
            onClick={() => void actions.start()}
          >
            {t("timerStart")}
          </button>
        )}
        <button
          type="button"
          className="pr-secondary"
          disabled={busy}
          onClick={() => void actions.extend()}
        >
          {t("timerExtend")}
        </button>
        <button
          type="button"
          className="pr-text-button"
          disabled={busy}
          onClick={() => void actions.reset()}
        >
          {t("timerReset")}
        </button>
      </div>
      <form
        className="pr-duration-form"
        onSubmit={(event) => {
          event.preventDefault()
          void actions.setDuration(Number(minutes))
        }}
      >
        <label>
          {t("timerDuration")}
          <input
            type="number"
            min="1"
            max="1440"
            step="1"
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
          />
        </label>
        <button type="submit" className="pr-secondary" disabled={busy}>
          {t("timerSetDuration")}
        </button>
      </form>
      {timer.status === "expired" && dismissedSeq !== timer.memoPromptSeq && (
        <div className="pr-notice pr-expiry" role="alert">
          <span>{t("timeExpired")}</span>
          <button type="button" className="pr-primary" onClick={props.onOpenMemo}>
            {t("openMemo")}
          </button>
          <button
            type="button"
            className="pr-text-button"
            onClick={() => setDismissedSeq(timer.memoPromptSeq)}
          >
            {t("dismiss")}
          </button>
        </div>
      )}
    </section>
  )
}
