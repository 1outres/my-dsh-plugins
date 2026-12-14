import { useEffect, useRef, useState } from "react"
import type { ConsultQuote } from "./consult"
import type { Translate } from "./types"

export function ConsultDialog(props: {
  readonly quote: ConsultQuote
  readonly onSend: (question: string, mode: "send" | "draft") => Promise<void>
  readonly onClose: () => void
  readonly t: Translate
}) {
  const { quote, t } = props
  const [question, setQuestion] = useState("")
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => input.current?.focus(), [])

  const send = async (mode: "send" | "draft" = "send"): Promise<void> => {
    setSending(true)
    setError(null)
    try {
      await props.onSend(question, mode)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
      setSending(false)
    }
  }

  return (
    <div className="pr-consult" role="dialog" aria-label={t("consultTitle")}>
      <div className="pr-consult-head">
        <strong>{t("consultTitle")}</strong>
        <span className="pr-muted">{quote.sectionLabel}</span>
      </div>
      {quote.kind === "section" ? (
        <p className="pr-consult-quote">{t("consultWholeSection")}</p>
      ) : (
        <blockquote className="pr-consult-quote">
          <p>{quote.text}</p>
          {quote.translation !== null && <p className="pr-japanese">{quote.translation}</p>}
        </blockquote>
      )}
      <textarea
        ref={input}
        className="pr-consult-input"
        value={question}
        rows={3}
        placeholder={t("consultPlaceholder")}
        disabled={sending}
        onChange={(event) => setQuestion(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void send()
          if (event.key === "Escape") props.onClose()
        }}
      />
      <p className="pr-muted pr-consult-note">{t("consultNote")}</p>
      {error !== null && (
        <p className="pr-notice pr-notice-error" role="alert">
          {t("consultFailed", { message: error })}
        </p>
      )}
      <div className="pr-consult-actions">
        <button type="button" className="pr-secondary" disabled={sending} onClick={props.onClose}>
          {t("consultCancel")}
        </button>
        <button
          type="button"
          className="pr-secondary"
          disabled={sending}
          title={t("consultDraftHint")}
          onClick={() => void send("draft")}
        >
          {t("consultDraft")}
        </button>
        <button type="button" className="pr-primary" disabled={sending} onClick={() => void send()}>
          {sending ? t("consultSending") : t("consultSend")}
        </button>
      </div>
    </div>
  )
}
