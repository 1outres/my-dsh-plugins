import { Switch } from "@deepseek-ai/dsh-client-ui-primitives/client"
import { draftOf } from "./codecs"
import { controlId, fieldLabel } from "./copy"
import { FieldFrame } from "./FieldFrame"
import type { FieldControlProps } from "./field-props"

export function SwitchField(props: FieldControlProps) {
  const { t, id, view } = props
  const draft = draftOf(view.draft, "switch")
  return (
    <FieldFrame
      t={t}
      label={<span id={controlId(id)}>{fieldLabel(t, id)}</span>}
      problem={undefined}
      problemId={`${controlId(id)}-problem`}
      overridden={view.overridden}
      disabled={props.disabled}
      onReset={() => props.reset(id)}
      layout="row"
      control={
        <Switch
          checked={draft.on}
          label={fieldLabel(t, id)}
          disabled={props.disabled}
          onChange={(on) => props.edit(id, { kind: "switch", on })}
        />
      }
    />
  )
}
