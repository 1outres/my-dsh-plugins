import { type FormEvent, useEffect, useRef, useState } from "react"
import type { RemoteHostKey, RemotePromptAnswer } from "../shared/types"
import { type RemotePendingInteraction, titleKeyOf } from "./pending"
import { summaryTargetOf } from "./prompt-target"
import { TargetSummary } from "./TargetSummary"
import type { Translate } from "./types"

export interface RemotePendingCardProps {
  readonly matched: RemotePendingInteraction
  readonly t: Translate
  readonly answer: (pending: RemotePendingInteraction, answer: RemotePromptAnswer) => Promise<void>
  readonly isOpen: (promptId: string) => boolean
}

export function RemotePendingCard(props: RemotePendingCardProps): React.JSX.Element {
  return <RemotePendingForm key={props.matched.key} {...props} />
}

function RemotePendingForm({
  matched,
  t,
  answer,
  isOpen,
}: RemotePendingCardProps): React.JSX.Element {
  const prompt = matched.prompt
  const [values, setValues] = useState<Record<string, string>>({})
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const active = useRef(true)
  const waiting = useRef(false)

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])

  const send = async (payload: RemotePromptAnswer): Promise<void> => {
    if (waiting.current || !isOpen(prompt.id)) return
    waiting.current = true
    setBusy(true)
    setError(undefined)
    try {
      await answer(matched, payload)
    } catch (caught) {
      waiting.current = false
      if (!active.current) return
      setBusy(false)
      if (isOpen(prompt.id)) {
        setError(caught instanceof Error ? caught.message : String(caught))
      }
    }
  }

  const submitValues = (event: FormEvent): void => {
    event.preventDefault()
    if (prompt.kind === "hostkey") {
      void send({ decision: "approve" })
      return
    }
    if (prompt.kind === "secret") {
      void send({ decision: "submit", values })
      return
    }
    void send({ decision: "approve", values })
  }

  const refuse = (): void => {
    const trimmed = reason.trim()
    void send({
      decision: "reject",
      ...(prompt.kind === "register" && trimmed.length > 0 ? { reason: trimmed } : {}),
    })
  }

  const summaryTarget = summaryTargetOf(prompt)
  const title = t(titleKeyOf(prompt.kind))
  const refuseLabel =
    prompt.kind === "register"
      ? t("card.register.reject")
      : prompt.kind === "hostkey"
        ? t("card.hostkey.reject")
        : t("card.cancel")
  const acceptLabel =
    prompt.kind === "register"
      ? t("card.register.approve")
      : prompt.kind === "hostkey"
        ? t("card.hostkey.accept")
        : t("card.secret.submit")

  return (
    <form className="remote-composer-root" onSubmit={submitValues}>
      <div className="remote-composer-card">
        <div className="remote-composer-strip">
          <span className="remote-composer-dot" aria-hidden="true" />
          <span>{t("state.waiting")}</span>
        </div>
        <section className="remote-composer-body" aria-label={title}>
          <div className="remote-composer-title">{title}</div>
          {prompt.retry === true ? (
            <div className="remote-warning">{t("card.secret.retry")}</div>
          ) : null}
          {prompt.detail !== undefined && prompt.kind !== "register" ? (
            <div className="remote-summary">{prompt.detail}</div>
          ) : null}
          {summaryTarget !== undefined ? (
            <>
              <div className="remote-composer-note">
                {prompt.kind === "register"
                  ? t("card.register.detail")
                  : t("card.secret.trustedDetail")}
              </div>
              <TargetSummary target={summaryTarget} t={t} />
            </>
          ) : null}
          {prompt.kind === "hostkey" ? <HostKeySummary hostKey={prompt.hostKey} t={t} /> : null}
          {prompt.fields.map((field) => (
            <div className="remote-field" key={field.name}>
              <label htmlFor={`remote-${prompt.id}-${field.name}`}>
                {fieldLabel(t, field.name, field.label)}
              </label>
              <input
                id={`remote-${prompt.id}-${field.name}`}
                className="remote-input"
                type={field.masked ? "password" : "text"}
                autoComplete="off"
                disabled={busy}
                required
                value={values[field.name] ?? ""}
                onChange={(event) => setValues({ ...values, [field.name]: event.target.value })}
              />
            </div>
          ))}
          {prompt.kind === "register" ? (
            <div className="remote-field">
              <label htmlFor={`remote-${prompt.id}-reason`}>{t("card.reason")}</label>
              <textarea
                id={`remote-${prompt.id}-reason`}
                className="remote-textarea"
                disabled={busy}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          ) : null}
          {error !== undefined ? <div className="remote-error">{error}</div> : null}
        </section>
        <div className="remote-composer-actions">
          <button
            className="remote-composer-button remote-composer-button-outline"
            type="button"
            disabled={busy}
            onClick={refuse}
          >
            {refuseLabel}
          </button>
          <button
            className="remote-composer-button remote-composer-button-primary"
            type="submit"
            disabled={busy}
          >
            {acceptLabel}
          </button>
        </div>
      </div>
    </form>
  )
}

function HostKeySummary({
  hostKey,
  t,
}: {
  hostKey: RemoteHostKey | undefined
  t: Translate
}): React.JSX.Element {
  return (
    <>
      <div className="remote-composer-note">{t("card.hostkey.detail")}</div>
      <dl className="remote-grid">
        <dt>{t("label.hostKeyHost")}</dt>
        <dd>{hostKey?.host ?? ""}</dd>
        <dt>{t("label.algorithm")}</dt>
        <dd>{hostKey?.algorithm ?? ""}</dd>
        <dt>{t("label.fingerprint")}</dt>
        <dd className="remote-fingerprint">{hostKey?.fingerprint ?? ""}</dd>
      </dl>
    </>
  )
}

function fieldLabel(t: Translate, name: string, fallback: string): string {
  const translated = t(`field.${name}`)
  return translated === `field.${name}` ? fallback : translated
}
