import type { KeyboardEvent as ReactKeyboardEvent } from "react"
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
  if (!status.supported) return null
  return (
    <div className="dsh-mp-switch-row" title={t("fast.description")}>
      <span className="dsh-mp-switch-row-label">{t("fast.label")}</span>
      {pending && <Spinner size={12} />}
      <button
        type="button"
        role="switch"
        aria-checked={status.enabled}
        aria-label={t("fast.label")}
        tabIndex={-1}
        className={status.enabled ? "dsh-mp-switch dsh-mp-switch-on" : "dsh-mp-switch"}
        disabled={locked || pending}
        onKeyDown={onKeyDown}
        onClick={onToggle}
      >
        <span className="dsh-mp-switch-knob" aria-hidden="true" />
      </button>
    </div>
  )
}
