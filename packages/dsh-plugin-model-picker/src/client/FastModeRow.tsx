import { type KeyboardEvent as ReactKeyboardEvent, useId } from "react"
import type { FastModeStatus } from "./fast-mode"
import { Spinner } from "./icons"
import type { Translate } from "./types"

export interface FastModeRowProps {
  status: FastModeStatus
  pending: boolean
  locked: boolean
  onToggle: () => void
  onKeyDown?: (event: ReactKeyboardEvent) => void
  t: Translate
}

export function FastModeRow(props: FastModeRowProps) {
  const { status, pending, locked, onToggle, onKeyDown, t } = props
  const descriptionId = useId()
  if (!status.supported) return null
  const unavailable = locked || pending
  return (
    <div className="dsh-mp-switch-row" title={`${t("fast.description")} ${t("fast.saved")}`}>
      <span className="dsh-mp-switch-copy">
        <span className="dsh-mp-switch-row-label">{t("fast.label")}</span>
        <span id={descriptionId} className="dsh-mp-switch-row-description">
          {t("fast.description")}
        </span>
      </span>
      <span className="dsh-mp-switch-status">{pending ? <Spinner size={12} /> : null}</span>
      <button
        type="button"
        role="switch"
        aria-checked={status.enabled}
        aria-label={t("fast.label")}
        aria-describedby={descriptionId}
        aria-disabled={unavailable}
        tabIndex={-1}
        className={status.enabled ? "dsh-mp-switch dsh-mp-switch-on" : "dsh-mp-switch"}
        onKeyDown={onKeyDown}
        onClick={() => {
          if (!unavailable) onToggle()
        }}
      >
        <span className="dsh-mp-switch-knob" aria-hidden="true" />
      </button>
    </div>
  )
}
