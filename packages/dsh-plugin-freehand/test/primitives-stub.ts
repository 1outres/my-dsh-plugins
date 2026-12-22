import { createElement, type ReactNode } from "react"

type Props = Record<string, unknown> & { children?: ReactNode }

const element =
  (name: string) =>
  ({ children, ...props }: Props) =>
    createElement(
      `stub-${name.toLowerCase()}`,
      Object.fromEntries(
        Object.entries(props).flatMap(([key, value]) =>
          typeof value === "string" || typeof value === "number" || typeof value === "boolean"
            ? [[`data-${key.toLowerCase()}`, String(value)]]
            : [],
        ),
      ),
      children,
    )

export const Button = element("Button")
export const Tag = element("Tag")
export const Switch = element("Switch")
export const IconChevronDownOutlineRegular = element("Chevron")
export const IconCloseOutlineRegular = element("Close")
export const IconPlusOutlineRegular = element("Plus")
export const IconRefreshOutlineRegular = element("Refresh")

export function Menu(props: Props & { anchor: ReactNode }) {
  return createElement("stub-menu", null, props.anchor)
}

export function SettingsForm(props: Props & { state: { available: boolean } }) {
  return props.state.available ? createElement("stub-form", null, props.children) : null
}

export function SettingsValueField(
  props: Props & {
    label: string
    text: string
    invalid: boolean
    invalidLabel: string
    hint?: string
  },
) {
  return createElement(
    "stub-field",
    { "data-label": props.label },
    props.text,
    props.invalid ? props.invalidLabel : props.hint,
  )
}
