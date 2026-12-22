import { draftOf } from "./codecs"
import { controlId, fieldLabel, problemText } from "./copy"
import { FieldFrame } from "./FieldFrame"
import type { FieldControlProps } from "./field-props"

export function PricesField(props: FieldControlProps) {
  const { t, id, view } = props
  const draft = draftOf(view.draft, "prices")
  const inputId = controlId(id)
  const problemId = `${inputId}-problem`
  return (
    <FieldFrame
      t={t}
      label={
        <label htmlFor={inputId}>
          {fieldLabel(t, id)} <span className="fh-set-unit">{t("settings.unit.price")}</span>
        </label>
      }
      problem={view.problem === undefined ? undefined : problemText(t, view.problem)}
      problemId={problemId}
      overridden={view.overridden}
      disabled={props.disabled}
      onReset={() => props.reset(id)}
      layout="block"
      control={
        <textarea
          id={inputId}
          className="fh-set-textarea"
          rows={4}
          spellCheck={false}
          aria-describedby={view.problem === undefined ? undefined : problemId}
          placeholder={t("settings.pricesPlaceholder")}
          aria-invalid={view.problem === undefined ? undefined : true}
          value={draft.text}
          disabled={props.disabled}
          onChange={(event) => props.edit(id, { kind: "prices", text: event.target.value })}
        />
      }
    />
  )
}
