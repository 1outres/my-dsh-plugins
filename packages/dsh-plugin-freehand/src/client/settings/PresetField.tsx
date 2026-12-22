import {
  IconChevronDownOutlineRegular,
  Menu,
  type MenuEntry,
  Tag,
} from "@deepseek-ai/dsh-client-ui-primitives/client"
import { useState } from "react"
import type { RosterState } from "../roster-source"
import { draftOf } from "./codecs"
import { controlId, fieldLabel, problemText } from "./copy"
import { FieldFrame } from "./FieldFrame"
import type { FieldControlProps } from "./field-props"
import type { PresetChoice } from "./preset-choices"

export interface PresetFieldProps extends FieldControlProps {
  readonly choices: readonly PresetChoice[]
  readonly roster: RosterState["status"]
}

export function PresetField(props: PresetFieldProps) {
  const { t, id, view, choices } = props
  const [open, setOpen] = useState(false)
  const draft = draftOf(view.draft, "preset")
  const buttonId = controlId(id)
  const problemId = `${buttonId}-problem`
  const selected = choices.find((choice) => choice.id === draft.id)
  const items: MenuEntry[] = choices.map((choice) => ({ id: choice.id, label: choice.label }))
  const ready = props.roster === "ready"
  const missing = ready && selected !== undefined && !selected.offered
  const disabled = props.disabled || !ready
  const problem =
    props.roster === "failed"
      ? t("settings.presetsFailed")
      : view.problem === undefined
        ? undefined
        : problemText(t, view.problem)
  return (
    <FieldFrame
      t={t}
      label={<span id={`${buttonId}-label`}>{fieldLabel(t, id)}</span>}
      problem={problem}
      problemId={problemId}
      overridden={view.overridden}
      disabled={props.disabled}
      onReset={() => props.reset(id)}
      layout="row"
      control={
        <div className="fh-set-select-row">
          <Menu
            className="fh-set-select-anchor"
            portal
            align="end"
            autoFocus
            minWidthFromAnchor
            open={open && !disabled}
            onClose={() => setOpen(false)}
            items={items}
            selectedId={draft.id}
            onSelect={(preset) => {
              setOpen(false)
              if (preset !== draft.id) props.edit(id, { kind: "preset", id: preset })
            }}
            anchor={
              <button
                type="button"
                id={buttonId}
                className="fh-set-select"
                disabled={disabled}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-labelledby={`${buttonId}-label ${buttonId}-value`}
                aria-describedby={problem === undefined ? undefined : problemId}
                onClick={() => setOpen(!open)}
              >
                <span id={`${buttonId}-value`} className="fh-set-select-value">
                  {props.roster === "loading"
                    ? t("settings.loading")
                    : (selected?.label ?? draft.id)}
                </span>
                <IconChevronDownOutlineRegular size={12} />
              </button>
            }
          />
          {missing ? <Tag tone="warning">{t("settings.presetMissing")}</Tag> : null}
        </div>
      }
    />
  )
}
