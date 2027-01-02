import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import type { UsageSnapshot, UsageStatus, UsageWindow } from "../shared/contract"
import { STATE_KEYS } from "./config"
import {
  formatAbsoluteReset,
  formatTooltipUpdated,
  orderedWindows,
  otherWindows,
  percentOf,
  primaryWindow,
  type Tone,
  timeLeftLabel,
  toneOfPercent,
  windowLabel,
} from "./format"
import { createPositionTracker } from "./popover-position"
import type { Translate, UsageBridge } from "./types"
import { UsagePopover } from "./UsagePopover"

export interface UsageFooterProps {
  wide: boolean
  bridge: UsageBridge
  openSettings?: () => void
  t: Translate
  locale?: string
  now?: number
  defaultOpen?: boolean
}

const REFRESH_MS = 30_000

const useMeasureLayout = typeof window === "undefined" ? useEffect : useLayoutEffect

function toneWidth(percent: number): string {
  return `${Math.max(0, Math.min(100, percent))}%`
}

function Mark(): React.JSX.Element {
  return (
    <svg
      className="dsh-gu-mark"
      viewBox="0 0 24 24"
      width={16}
      height={16}
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3" y="4" width="18" height="14" rx="4" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M8 17.5 6.5 21 11 17.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M8 9.5V13M12 8v5M16 10.5V13"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  )
}

function Meter({ percent }: { percent: number }): React.JSX.Element {
  return (
    <span className="dsh-gu-meter">
      <span className="dsh-gu-fill" style={{ width: toneWidth(percent) }} />
    </span>
  )
}

function PrimaryWindow({
  entry,
  now,
  t,
}: {
  entry: UsageWindow
  now: number
  t: Translate
}): React.JSX.Element {
  const percent = percentOf(entry.usedPercent)
  const passed = entry.resetsAt !== null && entry.resetsAt <= now
  const tone = toneOfPercent(percent)
  return (
    <span
      className={`dsh-gu-footer-primary dsh-gu-tone-${tone}`}
      data-window={entry.durationMins ?? "unknown"}
    >
      <span className="dsh-gu-label">{windowLabel(entry.durationMins, t)}</span>
      <Meter percent={percent} />
      {passed ? (
        <span className="dsh-gu-none">{t("value.none")}</span>
      ) : (
        <>
          <span className="dsh-gu-percent">{percent}%</span>
          <span className="dsh-gu-when">{timeLeftLabel(entry.resetsAt, now, t)}</span>
        </>
      )}
    </span>
  )
}

function SecondaryWindow({
  entry,
  now,
  t,
}: {
  entry: UsageWindow
  now: number
  t: Translate
}): React.JSX.Element {
  const percent = percentOf(entry.usedPercent)
  const passed = entry.resetsAt !== null && entry.resetsAt <= now
  const tone = toneOfPercent(percent)
  return (
    <span
      className={`dsh-gu-footer-secondary dsh-gu-tone-${tone}`}
      data-window={entry.durationMins ?? "unknown"}
    >
      {passed
        ? `· ${windowLabel(entry.durationMins, t)} ${t("value.none")}`
        : `· ${windowLabel(entry.durationMins, t)} ${percent}%`}
    </span>
  )
}

function Ring({
  percent,
  tone,
  filled,
}: {
  percent: number
  tone: Tone
  filled: boolean
}): React.JSX.Element {
  return (
    <span className={`dsh-gu-ring-cell dsh-gu-tone-${tone}`}>
      <svg
        className="dsh-gu-ring"
        viewBox="0 0 16 16"
        width={16}
        height={16}
        aria-hidden="true"
        focusable="false"
      >
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          stroke="var(--dsw-alias-bg-layer-2)"
          strokeWidth="2"
        />
        {filled ? (
          <circle
            cx="8"
            cy="8"
            r="6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            pathLength={100}
            strokeDasharray={`${Math.max(0, Math.min(100, percent))} 100`}
            strokeLinecap="round"
            transform="rotate(-90 8 8)"
          />
        ) : null}
      </svg>
    </span>
  )
}

function snapshotFor(status: UsageStatus | null): UsageSnapshot | null {
  if (status === null || status.snapshot === null) return null
  if (status.state !== "ready" && status.state !== "error") return null
  return status.snapshot
}

export function UsageFooter({
  wide,
  bridge,
  openSettings,
  t,
  locale,
  now,
  defaultOpen = false,
}: UsageFooterProps): React.JSX.Element | null {
  const state = useSyncExternalStore(
    bridge.store.subscribe,
    bridge.store.getSnapshot,
    bridge.store.getSnapshot,
  )
  const [open, setOpen] = useState(defaultOpen)
  const [clock, setClock] = useState(() => Date.now())
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [positionTracker] = useState(createPositionTracker)
  const position = useSyncExternalStore(
    positionTracker.subscribe,
    positionTracker.getSnapshot,
    positionTracker.getSnapshot,
  )
  const current = now ?? clock

  useEffect(() => {
    if (now !== undefined) return
    const timer = setInterval(() => setClock(Date.now()), REFRESH_MS)
    return () => clearInterval(timer)
  }, [now])

  useMeasureLayout(() => {
    if (!open) return
    const button = buttonRef.current
    if (button === null) return
    return positionTracker.follow(button, window, wide)
  }, [open, positionTracker, wide])

  useEffect(() => {
    if (!open) return
    void bridge.openPopover()
  }, [open, bridge])

  const close = useCallback((returnFocus: boolean): void => {
    setOpen(false)
    if (returnFocus) buttonRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault()
        close(true)
      }
    }
    const onPointer = (event: PointerEvent): void => {
      const root = rootRef.current
      if (root !== null && event.target instanceof Node && !root.contains(event.target)) {
        close(true)
      }
    }
    document.addEventListener("keydown", onKey)
    document.addEventListener("pointerdown", onPointer)
    return () => {
      document.removeEventListener("keydown", onKey)
      document.removeEventListener("pointerdown", onPointer)
    }
  }, [open, close])

  if (!state.connected) return null

  const status = state.status
  const snapshot = snapshotFor(status)
  const windows = snapshot === null ? [] : orderedWindows(snapshot)
  const primary = snapshot === null ? null : primaryWindow(snapshot)
  const others = snapshot === null ? [] : otherWindows(snapshot)
  const tone = primary === null ? "normal" : toneOfPercent(percentOf(primary.usedPercent))
  const tooltip =
    status === null
      ? undefined
      : snapshot === null
        ? t(STATE_KEYS[status.state])
        : [
            ...windows.map((entry) =>
              t("bar.tooltip.window", {
                label: windowLabel(entry.durationMins, t),
                percent: percentOf(entry.usedPercent),
                reset:
                  entry.resetsAt === null
                    ? t("value.none")
                    : formatAbsoluteReset(entry.resetsAt, locale),
              }),
            ),
            formatTooltipUpdated(snapshot.observedAt, current, t),
          ].join("\n")

  const openSettingsFromPopover =
    openSettings === undefined
      ? undefined
      : (): void => {
          setOpen(false)
          openSettings()
        }

  return (
    <div className="dsh-gu-footer-root" ref={rootRef}>
      <button
        type="button"
        className={`dsh-gu-footer${wide ? "" : ` dsh-gu-tone-${tone}`}`}
        data-rail={wide ? undefined : ""}
        aria-label={t("popover.title")}
        title={tooltip}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
        ref={buttonRef}
      >
        {wide ? (
          <>
            <Mark />
            <span className="dsh-gu-footer-text">
              {primary === null ? (
                <span className="dsh-gu-none">{t("value.none")}</span>
              ) : (
                <>
                  <PrimaryWindow entry={primary} now={current} t={t} />
                  {others.map((entry) => (
                    <SecondaryWindow
                      key={`${entry.durationMins ?? "unknown"}-${entry.resetsAt ?? "none"}`}
                      entry={entry}
                      now={current}
                      t={t}
                    />
                  ))}
                </>
              )}
            </span>
          </>
        ) : (
          <Ring
            percent={primary === null ? 0 : percentOf(primary.usedPercent)}
            tone={tone}
            filled={primary !== null && (primary.resetsAt === null || primary.resetsAt > current)}
          />
        )}
      </button>
      {open ? (
        <UsagePopover
          now={current}
          t={t}
          locale={locale}
          status={status}
          position={position}
          refresh={() => bridge.refresh()}
          openSettings={openSettingsFromPopover}
        />
      ) : null}
    </div>
  )
}
