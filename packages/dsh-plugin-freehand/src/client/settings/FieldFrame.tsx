import { IconRefreshOutlineRegular } from "@deepseek-ai/dsh-client-ui-primitives/client"
import type { ReactNode } from "react"
import type { Translate } from "../types"

export interface FieldFrameProps {
  readonly t: Translate
  readonly label: ReactNode
  readonly problem: string | undefined
  readonly problemId: string
  readonly overridden: boolean
  readonly disabled: boolean
  readonly onReset: () => void
  readonly control: ReactNode
  readonly layout: "row" | "block"
  readonly children?: ReactNode
}

export function FieldFrame(props: FieldFrameProps) {
  const reset = props.overridden ? (
    <button
      type="button"
      className="fh-set-icon-button"
      aria-label={props.t("settings.reset")}
      title={props.t("settings.reset")}
      disabled={props.disabled}
      onClick={props.onReset}
    >
      <IconRefreshOutlineRegular size={14} />
    </button>
  ) : null
  return (
    <div className="fh-set-field" data-layout={props.layout}>
      <div className="fh-set-row">
        <div className="fh-set-label">{props.label}</div>
        <div className="fh-set-control">
          {props.layout === "row" ? props.control : null}
          {reset}
        </div>
      </div>
      {props.layout === "block" ? props.control : null}
      {props.children}
      {props.problem === undefined ? null : (
        <p id={props.problemId} className="fh-set-invalid" role="alert">
          {props.problem}
        </p>
      )}
    </div>
  )
}
