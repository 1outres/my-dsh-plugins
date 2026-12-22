import {
  Button,
  IconChevronDownOutlineRegular,
  SettingsForm,
} from "@deepseek-ai/dsh-client-ui-primitives/client"
import { useId, useState } from "react"
import type { PresetName } from "../preset-label"
import type { RosterState } from "../roster-source"
import type { SelectorHook, Translate } from "../types"
import { draftOf } from "./codecs"
import { sectionTitle } from "./copy"
import type { FieldControlProps } from "./field-props"
import { fieldSpec, type PresetScope, SECTIONS, type SectionSpec } from "./fields"
import { ModelListField } from "./ModelListField"
import { PresetField } from "./PresetField"
import { PricesField } from "./PricesField"
import { presetChoices } from "./preset-choices"
import { SwitchField } from "./SwitchField"
import type { SettingsPageEntry, SettingsPageState } from "./settings-feature"
import { IntegerField, TextListField } from "./TextField"

export interface SettingsPageProps extends Omit<SettingsPageEntry, "hooks"> {
  readonly view: "summary" | "page"
  readonly t: Translate
  readonly useFreehandSettings: SelectorHook<SettingsPageState>
}

export function SettingsPage(props: SettingsPageProps) {
  const { t } = props
  const state = props.useFreehandSettings((value) => value)
  if (props.view === "summary") return t("settings.summary")
  const { form } = state
  return (
    <SettingsForm
      labels={{
        unavailable: t("settings.unavailable"),
        readOnly: t("settings.readOnly"),
        saveFailed: t("settings.saveFailed"),
        save: t("settings.save"),
        saving: t("settings.saving"),
      }}
      state={form}
      onSave={props.save}
      onDiscard={props.discard}
    >
      <div className="fh-set">
        {form.conflicted ? (
          <div className="fh-set-conflict" role="status">
            <span>{t("settings.conflict")}</span>
            <Button variant="outline" size="sm" onClick={props.discard}>
              {t("settings.discard")}
            </Button>
          </div>
        ) : null}
        {SECTIONS.map((section) =>
          section.collapsed ? (
            <CollapsedSection key={section.id} {...props} section={section} state={state} />
          ) : (
            <Section key={section.id} {...props} section={section} state={state} />
          ),
        )}
      </div>
    </SettingsForm>
  )
}

interface SectionProps extends SettingsPageProps {
  readonly section: SectionSpec
  readonly state: SettingsPageState
}

function Section(props: SectionProps) {
  const headingId = useId()
  return (
    <section className="fh-set-section" aria-labelledby={headingId}>
      <h3 className="fh-set-heading" id={headingId}>
        {sectionTitle(props.t, props.section.id)}
      </h3>
      <Fields {...props} />
    </section>
  )
}

function CollapsedSection(props: SectionProps) {
  const contentId = useId()
  const [open, setOpen] = useState(false)
  const flagged = props.section.fields.some(
    (id) => props.state.form.fields[id].problem !== undefined,
  )
  const expanded = open || flagged
  return (
    <section className="fh-set-section">
      <h3 className="fh-set-heading">
        <button
          type="button"
          className="fh-set-disclosure"
          aria-expanded={expanded}
          aria-controls={contentId}
          onClick={() => setOpen(!expanded)}
        >
          <span>{sectionTitle(props.t, props.section.id)}</span>
          <IconChevronDownOutlineRegular size={12} />
        </button>
      </h3>
      <div id={contentId} hidden={!expanded}>
        {expanded ? <Fields {...props} /> : null}
      </div>
    </section>
  )
}

function Fields(props: SectionProps) {
  const { form, catalog, roster } = props.state
  const disabled = !form.writable || form.saving
  return (
    <div className="fh-set-fields">
      {props.section.fields.map((id) => {
        const control: FieldControlProps = {
          t: props.t,
          id,
          view: form.fields[id],
          disabled,
          edit: props.edit,
          reset: props.reset,
        }
        return (
          <Field
            key={id}
            control={control}
            catalog={catalog}
            roster={roster}
            presetName={props.presetName}
            retryCatalog={props.retryCatalog}
          />
        )
      })}
    </div>
  )
}

interface FieldProps {
  readonly control: FieldControlProps
  readonly catalog: SettingsPageState["catalog"]
  readonly roster: RosterState
  readonly presetName: PresetName
  readonly retryCatalog: () => void
}

function Field({ control, catalog, roster, presetName, retryCatalog }: FieldProps) {
  const spec = fieldSpec(control.id)
  switch (spec.kind) {
    case "integer":
      return <IntegerField {...control} />
    case "switch":
      return <SwitchField {...control} />
    case "textList":
      return <TextListField {...control} />
    case "prices":
      return <PricesField {...control} />
    case "modelList":
      return <ModelListField {...control} catalog={catalog} retryCatalog={retryCatalog} />
    case "preset":
      return (
        <PresetChoiceField
          control={control}
          scope={spec.presets}
          roster={roster}
          presetName={presetName}
        />
      )
  }
}

function PresetChoiceField(props: {
  readonly control: FieldControlProps
  readonly scope: PresetScope
  readonly roster: RosterState
  readonly presetName: PresetName
}) {
  const { control, roster } = props
  const presets = roster.status === "ready" ? roster.presets : []
  const current = draftOf(control.view.draft, "preset").id
  return (
    <PresetField
      {...control}
      choices={presetChoices(presets, current, props.scope, props.presetName)}
      roster={roster.status}
    />
  )
}
