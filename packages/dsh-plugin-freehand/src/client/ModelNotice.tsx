import { useEffect } from "react"
import { Icon } from "./Icon"
import { type NoticeView, noticeText } from "./notice-view"
import type { PresetName } from "./preset-label"
import type { SelectorHook, Translate } from "./types"

export interface ModelNoticeProps {
  readonly useFreehandModelNotice: SelectorHook<NoticeView>
  readonly t: Translate
  readonly presetName: PresetName
  readonly connect: () => () => void
  readonly close: () => void
}

export function ModelNotice({
  useFreehandModelNotice,
  t,
  presetName,
  connect,
  close,
}: ModelNoticeProps) {
  useEffect(() => connect(), [connect])
  const view = useFreehandModelNotice((value) => value)
  const text = noticeText(view, t, presetName)
  if (text === null) return null
  const closeLabel = t("notice.close")
  return (
    <div className="fh-notice-dock">
      <div className="fh-notice" role="status" data-kind={view.kind}>
        <Icon
          glyph={view.kind === "warning" ? "info-outline" : "agent-preset-outline"}
          size={14}
          className="fh-notice-icon"
        />
        <span className="fh-notice-text">{text}</span>
        <button
          type="button"
          className="fh-notice-close"
          aria-label={closeLabel}
          title={closeLabel}
          onClick={close}
        >
          <Icon glyph="close-outline" size={10} />
        </button>
      </div>
    </div>
  )
}
