import { useEffect, useRef, useState } from "react"
import { MEMO_QUESTION_IDS, type PaperReference } from "../shared/model"
import { ReferencePicker } from "./ReferencePicker"
import type { MemoDraftStore } from "./state/memo"
import type { Translate } from "./types"

export function MemoPanel(props: {
  readonly store: MemoDraftStore
  readonly state: ReturnType<MemoDraftStore["getSnapshot"]>
  readonly references: readonly PaperReference[]
  readonly open: boolean
  readonly focusSeq: number
  readonly onClose: () => void
  readonly t: Translate
}) {
  const firstField = useRef<HTMLTextAreaElement>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  useEffect(() => {
    if (props.open && props.focusSeq > 0) firstField.current?.focus()
  }, [props.open, props.focusSeq])
  if (!props.open) return null
  const { state, t } = props
  const unanswered = props.store.unansweredQuestions().length
  return (
    <aside
      className="pr-memo-panel"
      aria-label={t("memo")}
      onKeyDown={(event) => {
        if (event.key === "Escape") props.onClose()
      }}
    >
      <header className="pr-drawer-header">
        <h2>{t("memo")}</h2>
        <button
          type="button"
          className="pr-icon-button"
          onClick={props.onClose}
          aria-label={t("close")}
        >
          ×
        </button>
      </header>
      {state.status === "saving" && <p className="pr-save-state">{t("memoSaving")}</p>}
      {state.status === "saved" && <p className="pr-save-state">{t("memoSaved")}</p>}
      {state.status === "conflict" && (
        <div className="pr-notice pr-notice-error pr-notice-stack" role="alert">
          <span>{t("memoConflict")}</span>
          <div className="pr-button-row">
            <button type="button" className="pr-primary" onClick={props.store.reapply}>
              {t("reapplyMemo")}
            </button>
            <button type="button" className="pr-secondary" onClick={props.store.useServerMemo}>
              {t("useServerMemo")}
            </button>
          </div>
        </div>
      )}
      {state.status === "error" && (
        <div className="pr-notice pr-notice-error" role="alert">
          <span>{t("memoError", { message: state.error?.message ?? "unknown" })}</span>
          <button type="button" className="pr-secondary" onClick={props.store.retry}>
            {t("memoRetry")}
          </button>
        </div>
      )}
      {unanswered > 0 && <p className="pr-muted">{t("memoUnresolved", { count: unanswered })}</p>}
      <div className="pr-memo-fields">
        {MEMO_QUESTION_IDS.map((question, index) => (
          <div className="pr-memo-question" key={question}>
            <label htmlFor={`pr-memo-${question}`}>
              {index + 1}. {t(`memo.${question}`)}
            </label>
            <textarea
              id={`pr-memo-${question}`}
              ref={index === 0 ? firstField : undefined}
              rows={4}
              value={state.draft?.[question].text ?? ""}
              onChange={(event) => props.store.edit(question, event.target.value)}
              disabled={state.draft === null || state.status === "conflict"}
            />
            {question === "q6" && (
              <>
                <button
                  type="button"
                  className="pr-secondary"
                  aria-expanded={pickerOpen}
                  onClick={() => setPickerOpen((open) => !open)}
                  disabled={state.status === "conflict"}
                >
                  {t("referencePicker")}
                </button>
                {pickerOpen && (
                  <ReferencePicker
                    references={props.references}
                    selected={state.draft?.q6.referenceIds ?? []}
                    onToggle={props.store.toggleReference}
                    disabled={state.status === "conflict"}
                    t={t}
                  />
                )}
              </>
            )}
          </div>
        ))}
      </div>
    </aside>
  )
}
