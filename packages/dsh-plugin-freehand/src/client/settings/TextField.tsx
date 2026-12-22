import { draftOf } from "./codecs"
import { controlId, fieldLabel, problemText, unitLabel } from "./copy"
import { FieldFrame } from "./FieldFrame"
import type { FieldControlProps } from "./field-props"
import { fieldSpec } from "./fields"

export function IntegerField(props: FieldControlProps) {
  const { t, id, view } = props
  const spec = fieldSpec(id)
  if (spec.kind !== "integer") throw new Error(`freehand: ${id} is not a number field`)
  const draft = draftOf(view.draft, "integer")
  const inputId = controlId(id)
  const problemId = `${inputId}-problem`
  const invalid = view.problem !== undefined
  return (
    <FieldFrame
      t={t}
      label={<label htmlFor={inputId}>{fieldLabel(t, id)}</label>}
      problem={invalid && view.problem !== undefined ? problemText(t, view.problem) : undefined}
      problemId={problemId}
      overridden={view.overridden}
      disabled={props.disabled}
      onReset={() => props.reset(id)}
      layout="row"
      control={
        <span className="fh-set-number" data-invalid={invalid ? "" : undefined}>
          <input
            id={inputId}
            className="fh-set-number-input"
            type="text"
            inputMode="numeric"
            value={draft.text}
            disabled={props.disabled}
            aria-invalid={invalid ? true : undefined}
            aria-describedby={invalid ? problemId : undefined}
            onChange={(event) => props.edit(id, { kind: "integer", text: event.target.value })}
          />
          <span className="fh-set-unit">{unitLabel(t, spec.unit)}</span>
        </span>
      }
    />
  )
}

export function TextListField(props: FieldControlProps) {
  const { t, id, view } = props
  const draft = draftOf(view.draft, "textList")
  const inputId = controlId(id)
  return (
    <FieldFrame
      t={t}
      label={<label htmlFor={inputId}>{fieldLabel(t, id)}</label>}
      problem={undefined}
      problemId={`${inputId}-problem`}
      overridden={view.overridden}
      disabled={props.disabled}
      onReset={() => props.reset(id)}
      layout="block"
      control={
        <input
          id={inputId}
          className="fh-set-text-input"
          type="text"
          spellCheck={false}
          autoComplete="off"
          value={draft.text}
          disabled={props.disabled}
          onChange={(event) => props.edit(id, { kind: "textList", text: event.target.value })}
        />
      }
    />
  )
}
