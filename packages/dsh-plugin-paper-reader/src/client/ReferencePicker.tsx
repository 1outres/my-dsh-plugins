import { useState } from "react"
import type { PaperReference, ReferenceId } from "../shared/model"
import type { Translate } from "./types"

export function ReferencePicker(props: {
  readonly references: readonly PaperReference[]
  readonly selected: readonly ReferenceId[]
  readonly onToggle: (referenceId: ReferenceId) => void
  readonly disabled: boolean
  readonly t: Translate
}) {
  const [filter, setFilter] = useState("")
  const normalized = filter.trim().toLocaleLowerCase()
  const visible = props.references.filter((reference) =>
    `${reference.label ?? ""} ${reference.text}`.toLocaleLowerCase().includes(normalized),
  )
  return (
    <div className="pr-reference-picker">
      <label>
        {props.t("filterReferences")}
        <input
          type="search"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          disabled={props.disabled}
        />
      </label>
      <p className="pr-muted">{props.t("selectedReferences", { count: props.selected.length })}</p>
      <div className="pr-reference-options">
        {visible.map((reference) => (
          <label className="pr-reference-option" key={reference.id}>
            <input
              type="checkbox"
              checked={props.selected.includes(reference.id)}
              onChange={() => props.onToggle(reference.id)}
              disabled={props.disabled}
            />
            <span>
              {reference.label !== null && <strong>{reference.label} </strong>}
              {reference.text}
            </span>
          </label>
        ))}
      </div>
    </div>
  )
}
