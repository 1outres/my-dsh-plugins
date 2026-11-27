import type { ReactNode } from "react"
import { attentionCount } from "../search"
import type { ViewMode } from "../state/mode"
import type { SelectorHook, StandardProps, Translate } from "../types"
import { InboxIcon } from "./icons"

export interface ModeToggleInjected {
  readonly hooks: { readonly mode: unknown }
  readonly toggle: () => void
}

export type ModeToggleProps = Pick<
  StandardProps,
  "useSessions" | "useSessionStatus" | "useWorkspaces"
> &
  Omit<ModeToggleInjected, "hooks"> & {
    readonly children: ReactNode
    readonly wide: boolean
    readonly useMode: SelectorHook<ViewMode>
    readonly t: Translate
  }

function AttentionBadge(
  props: Pick<ModeToggleProps, "useSessions" | "useSessionStatus" | "useWorkspaces">,
) {
  const list = props.useSessions((state) => state)
  const statuses = props.useSessionStatus((state) => state)
  const archived = props.useWorkspaces((state) => state.archivedSessionIds)
  const count = attentionCount(list, statuses, new Set(archived))
  return count === 0 ? null : <span className="dsh-inbox-badge" aria-hidden="true" />
}

export function ModeToggle(props: ModeToggleProps) {
  const { children, wide, t, toggle } = props
  const mode = props.useMode((value) => value)
  const inbox = mode === "inbox"
  const label = inbox ? t("toggle.toWorkspaces") : t("toggle.toInbox")
  return (
    <>
      <button
        type="button"
        className="dsh-inbox-toggle"
        data-rail={wide ? undefined : ""}
        aria-pressed={inbox}
        aria-label={label}
        title={label}
        onClick={toggle}
      >
        <InboxIcon size={wide ? 16 : 18} />
        {inbox ? null : (
          <AttentionBadge
            useSessions={props.useSessions}
            useSessionStatus={props.useSessionStatus}
            useWorkspaces={props.useWorkspaces}
          />
        )}
      </button>
      {children}
    </>
  )
}
