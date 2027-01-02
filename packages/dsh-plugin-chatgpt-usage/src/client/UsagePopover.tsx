import { useState } from "react"
import type { UsageStatus, UsageWindow } from "../shared/contract"
import { ERROR_KEYS, NOTICE_KEYS, STATE_KEYS, USAGE_PAGE_URL } from "./config"
import {
  creditsValue,
  formatPlan,
  formatUpdated,
  orderedWindowsByDuration,
  percentOf,
  resetTimeLabel,
  toneOfPercent,
  windowLabel,
} from "./format"
import type { PopoverPosition } from "./popover-position"
import type { Translate } from "./types"

export interface UsagePopoverProps {
  now: number
  t: Translate
  locale?: string
  status: UsageStatus | null
  position?: PopoverPosition | null
  refresh: () => Promise<unknown>
  openSettings?: () => void
}

function toneWidth(percent: number): string {
  return `${Math.max(0, Math.min(100, percent))}%`
}

function WindowRow({
  entry,
  now,
  t,
  locale,
}: {
  entry: UsageWindow
  now: number
  t: Translate
  locale?: string
}): React.JSX.Element {
  const percent = percentOf(entry.usedPercent)
  const tone = toneOfPercent(percent)
  return (
    <div className={`dsh-gu-row dsh-gu-tone-${tone}`} data-window={entry.durationMins ?? "unknown"}>
      <span className="dsh-gu-row-name">{windowLabel(entry.durationMins, t)}</span>
      <span className="dsh-gu-meter">
        <span className="dsh-gu-fill" style={{ width: toneWidth(percent) }} />
      </span>
      <span className="dsh-gu-row-value">{percent}%</span>
      <span className="dsh-gu-row-when">{resetTimeLabel(entry.resetsAt, now, locale, t)}</span>
    </div>
  )
}

function InfoRow({ name, value }: { name: string; value: string }): React.JSX.Element {
  return (
    <div className="dsh-gu-info">
      <span className="dsh-gu-info-name">{name}</span>
      <span className="dsh-gu-info-value">{value}</span>
    </div>
  )
}

export function UsagePopover({
  now,
  t,
  locale,
  status,
  position,
  refresh,
  openSettings,
}: UsagePopoverProps): React.JSX.Element {
  const [refreshing, setRefreshing] = useState(false)
  const snapshot = status?.snapshot ?? null
  const showWindows =
    status !== null && (status.state === "ready" || status.state === "error") && snapshot !== null
  const credits = snapshot === null ? null : creditsValue(snapshot.credits, t)
  const plan = snapshot === null ? null : (formatPlan(snapshot.planType) ?? t("value.unknown"))
  const windows = snapshot === null ? [] : orderedWindowsByDuration(snapshot)

  const onRefresh = (): void => {
    if (refreshing) return
    setRefreshing(true)
    void Promise.resolve(refresh()).finally(() => setRefreshing(false))
  }

  return (
    <div
      className="dsh-gu-popover"
      role="dialog"
      aria-label={t("popover.title")}
      data-usage-popover=""
      style={position === undefined || position === null ? undefined : position}
    >
      <span className="dsh-gu-material" aria-hidden="true" />
      <div className="dsh-gu-popover-body">
        <div className="dsh-gu-popover-header">
          <span className="dsh-gu-popover-title">{t("popover.title")}</span>
        </div>
        {status === null ? (
          <div className="dsh-gu-muted">{t("loading")}</div>
        ) : (
          <>
            {showWindows && snapshot !== null ? (
              <>
                {windows.map((entry) => (
                  <WindowRow
                    key={`${entry.durationMins ?? "unknown"}-${entry.resetsAt ?? "none"}`}
                    entry={entry}
                    now={now}
                    t={t}
                    locale={locale}
                  />
                ))}
                {credits === null ? null : <InfoRow name={t("popover.credits")} value={credits} />}
                <InfoRow name={t("popover.plan")} value={plan ?? t("value.unknown")} />
                <div className="dsh-gu-meta">
                  <span className="dsh-gu-muted">{formatUpdated(snapshot.observedAt, now, t)}</span>
                  {status.stale ? (
                    <span className="dsh-gu-muted" role="status">
                      {t("popover.stale")}
                    </span>
                  ) : null}
                </div>
                {status.lastReadError === null ? null : (
                  <div className="dsh-gu-error" role="alert" data-error="read">
                    {t(ERROR_KEYS[status.lastReadError])}
                  </div>
                )}
              </>
            ) : (
              <div className="dsh-gu-meta">
                <span className="dsh-gu-muted" role="status">
                  {t(STATE_KEYS[status.state])}
                </span>
                {status.lastReadError === null ? null : (
                  <div className="dsh-gu-error" role="alert" data-error="read">
                    {t(ERROR_KEYS[status.lastReadError])}
                  </div>
                )}
              </div>
            )}
            {status.lastLoginError === null ? null : (
              <div className="dsh-gu-error" role="alert" data-error="login">
                {t(ERROR_KEYS[status.lastLoginError])}
              </div>
            )}
            {status.accountMismatch ? (
              <div className="dsh-gu-warning" role="status">
                {t("accountMismatch", {
                  codexEmail: status.codexEmail ?? t("value.unknown"),
                  chatgptEmail: status.chatgptEmail ?? t("value.unknown"),
                })}
              </div>
            ) : null}
            {status.notice === null ? null : (
              <div className="dsh-gu-muted" role="status">
                {t(NOTICE_KEYS[status.notice])}
              </div>
            )}
            <div className="dsh-gu-actions">
              <button
                type="button"
                className="dsh-gu-button"
                disabled={refreshing}
                onClick={onRefresh}
              >
                {refreshing ? t("refreshing") : t("refresh")}
              </button>
              <a
                className="dsh-gu-link"
                href={USAGE_PAGE_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("openUsagePage")}
              </a>
              {openSettings === undefined ? null : (
                <button type="button" className="dsh-gu-button" onClick={openSettings}>
                  {t("openSettings")}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
