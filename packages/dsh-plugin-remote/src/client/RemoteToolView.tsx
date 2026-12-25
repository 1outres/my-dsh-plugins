import { useCallback, useSyncExternalStore } from "react"
import type { ContentBlock, PromptBridge, ToolCallBlock, ToolCallProps, Translate } from "./types"

export interface RemoteToolViewProps extends ToolCallProps {
  bridge: PromptBridge
  t: Translate
}

const TOOL_NAMES = [
  "remote_target_add",
  "remote_target_list",
  "remote_target_remove",
  "remote_serial_agents",
  "remote_exec",
  "remote_read",
  "remote_write",
  "remote_edit",
  "remote_session_open",
  "remote_session_send",
  "remote_session_read",
  "remote_session_break",
  "remote_session_close",
] as const

export const REMOTE_TOOL_NAMES: readonly string[] = TOOL_NAMES

/** One card for every remote_* tool call. */
export function RemoteToolView(props: RemoteToolViewProps): React.JSX.Element {
  const block = props.block as Partial<ToolCallBlock>
  const waiting = useWaiting(props.bridge, props.callId)
  return (
    <ResultRow
      block={block}
      phase={props.phase}
      toolName={props.toolName}
      t={props.t}
      callId={props.callId}
      waiting={waiting}
    />
  )
}

function useWaiting(bridge: PromptBridge, callId: string): boolean {
  const subscribe = useCallback((listener: () => void) => bridge.subscribe(listener), [bridge])
  const snapshot = useCallback(() => bridge.waiting(callId), [bridge, callId])
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

interface ResultRowProps {
  block: Partial<ToolCallBlock>
  phase: ToolCallProps["phase"]
  toolName: string
  callId: string
  t: Translate
  waiting: boolean
}

function ResultRow({ block, phase, toolName, t, waiting }: ResultRowProps): React.JSX.Element {
  const title = translateOr(t, `title.${toolName}`, toolName)
  const summary = summaryOf(block)
  const text = contentText(block)
  const isError = block.isError === true
  const status = waiting
    ? t("state.waiting")
    : phase === "result"
      ? isError
        ? t("state.error")
        : undefined
      : phase === "start"
        ? t("state.running")
        : t("state.preparing")
  return (
    <div className={`remote-card${isError ? " remote-card-waiting" : ""}`}>
      <div className="remote-head">
        <span>{title}</span>
        {status === undefined ? null : <span className="remote-badge">{status}</span>}
      </div>
      {summary.length === 0 ? null : <div className="remote-summary">{summary}</div>}
      {text.length === 0 ? null : text.length <= 1200 && !isError ? (
        <pre className="remote-pre">{text}</pre>
      ) : (
        <details className="remote-details" open={isError}>
          <summary>{isError ? t("state.error") : "Output"}</summary>
          <pre className="remote-pre">{text}</pre>
        </details>
      )}
    </div>
  )
}

function summaryOf(block: Partial<ToolCallBlock>): string {
  const args = block.args
  if (args === undefined) return ""
  const target = args.text("target")
  const agent = args.text("agent")
  const device = args.text("device")
  const command = args.text("command")
  const path = args.text("path")
  const session = args.text("sessionId")
  const parts: string[] = []
  if (target !== undefined) parts.push(target)
  if (agent !== undefined) parts.push(agent)
  if (device !== undefined) parts.push(device)
  if (session !== undefined) parts.push(session)
  if (path !== undefined) parts.push(path)
  if (command !== undefined) parts.push(command)
  return parts.join(" · ")
}

function contentText(block: Partial<ToolCallBlock>): string {
  const content: readonly ContentBlock[] = block.content ?? []
  return content
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n")
}

function translateOr(t: Translate, key: string, fallback: string): string {
  const translated = t(key)
  return translated === key ? fallback : translated
}
