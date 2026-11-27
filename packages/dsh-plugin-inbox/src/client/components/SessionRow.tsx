import type { KeyboardEvent, ReactNode } from "react"
import { relativeLabel } from "../format"
import type { ContextMenuBindings, MenuTarget, Translate } from "../types"
import type { InboxRow } from "../view-model"
import { AlarmIcon, CheckIcon, PinIcon, SunIcon, UndoIcon } from "./icons"
import { StatusLabel } from "./StatusLabel"

export interface RowHandlers {
  open(row: InboxRow): void
  settle(row: InboxRow): void
  unsettle(row: InboxRow): void
  wake(row: InboxRow): void
  openSnooze(row: InboxRow, anchor: HTMLElement): void
}

export interface SessionRowProps {
  readonly row: InboxRow
  readonly variant: "card" | "line"
  readonly now: number
  readonly t: Translate
  readonly handlers: RowHandlers
  readonly menuOpen: boolean
  readonly contextMenu: ContextMenuBindings
  readonly clockLabel: (at: number) => string
  readonly renderFactorySlot: (name: string, props: Record<string, unknown>) => ReactNode
  readonly renderSlot: (name: string, owner: Record<string, unknown>) => ReactNode
  readonly snippet?: string | null
}

function waitsForYou(row: InboxRow): boolean {
  const { kind } = row.status
  return kind === "approval" || kind === "plan-review" || kind === "question"
}

function Quick(props: {
  label: string
  onPress: (anchor: HTMLElement) => void
  children: ReactNode
  text?: boolean
}) {
  return (
    <button
      type="button"
      className={
        props.text === true
          ? "dsh-inbox-text-button dsh-inbox-quick"
          : "dsh-inbox-icon-button dsh-inbox-quick"
      }
      aria-label={props.label}
      title={props.label}
      onClick={(event) => {
        event.stopPropagation()
        props.onPress(event.currentTarget)
      }}
    >
      {props.children}
    </button>
  )
}

function restingTime(row: InboxRow, now: number, t: Translate, clockLabel: (at: number) => string) {
  const { placement } = row
  if (placement.section === "snoozed" && placement.snoozedUntil !== null) {
    return clockLabel(placement.snoozedUntil)
  }
  if (placement.section === "settled" && placement.settledAt !== null) {
    return relativeLabel(placement.settledAt, now, t)
  }
  return relativeLabel(placement.returnedAt, now, t)
}

export function SessionRow(props: SessionRowProps) {
  const { row, variant, now, t, handlers, menuOpen, contextMenu, clockLabel, snippet } = props
  const title = row.title ?? t("untitled")
  const target: MenuTarget = {
    kind: "session",
    value: { sessionId: row.id, displayTitle: row.title ?? "" },
  }
  const { section, woke } = row.placement
  const asleep = section === "snoozed" || woke
  const status = <StatusLabel status={row.status} now={now} t={t} />
  const showStatus = row.status.kind !== "idle"

  const quickActions = (
    <span className="dsh-inbox-actions">
      {asleep ? (
        <Quick label={t("action.wake")} onPress={() => handlers.wake(row)}>
          <SunIcon size={14} />
        </Quick>
      ) : waitsForYou(row) ? null : (
        <Quick label={t("action.snooze")} onPress={(anchor) => handlers.openSnooze(row, anchor)}>
          <AlarmIcon size={14} />
        </Quick>
      )}
      {section === "settled" ? (
        <Quick label={t("action.unsettle")} onPress={() => handlers.unsettle(row)}>
          <UndoIcon size={14} />
        </Quick>
      ) : variant === "card" ? (
        <Quick label={t("action.settle")} text onPress={() => handlers.settle(row)}>
          <CheckIcon size={13} />
          {t("action.settle")}
        </Quick>
      ) : (
        <Quick label={t("action.settle")} onPress={() => handlers.settle(row)}>
          <CheckIcon size={14} />
        </Quick>
      )}
      {props.renderFactorySlot("contextMenu.button", {
        target,
        label: t("action.more", { title }),
        className: "dsh-inbox-icon-button",
      })}
    </span>
  )

  const resting = (
    <span className="dsh-inbox-resting">
      {showStatus ? status : restingTime(row, now, t, clockLabel)}
      {props.renderSlot("sidebar.session.row.trailing", { sessionId: row.id })}
    </span>
  )

  const titleNode = (
    <span className={row.title === null ? "dsh-inbox-title dsh-inbox-untitled" : "dsh-inbox-title"}>
      {title}
    </span>
  )

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget) return
    if (event.key !== "Enter" && event.key !== " ") return
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    handlers.open(row)
  }
  const trigger = contextMenu.getTriggerProps(target, { onKeyDown }) as {
    readonly onContextMenu?: (event: unknown) => void
    readonly onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void
  }

  return (
    <div
      role="treeitem"
      tabIndex={0}
      aria-selected={row.selected}
      onContextMenu={trigger.onContextMenu}
      onKeyDown={trigger.onKeyDown ?? onKeyDown}
      className={
        variant === "card" ? "dsh-inbox-row dsh-inbox-card" : "dsh-inbox-row dsh-inbox-line"
      }
      data-inbox-row={row.id}
      data-selected={row.selected ? "" : undefined}
      data-attention={row.attention ? "" : undefined}
      data-menu-open={menuOpen ? "" : undefined}
      data-snippet={snippet !== undefined && snippet !== null ? "" : undefined}
      aria-label={title}
      onClick={() => handlers.open(row)}
    >
      {variant === "card" ? (
        <>
          <div className="dsh-inbox-meta">
            {row.pinned ? (
              <span className="dsh-inbox-pin" title={t("pinned")}>
                <PinIcon size={12} />
              </span>
            ) : null}
            <span className="dsh-inbox-workspace">{row.workspace ?? ""}</span>
            {resting}
            {quickActions}
          </div>
          <div className="dsh-inbox-main">{titleNode}</div>
        </>
      ) : (
        <>
          <div className="dsh-inbox-main">
            {titleNode}
            {resting}
            {quickActions}
          </div>
          {snippet !== undefined && snippet !== null ? (
            <div className="dsh-inbox-snippet">{snippet}</div>
          ) : null}
        </>
      )}
    </div>
  )
}
