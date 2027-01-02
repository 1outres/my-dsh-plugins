import type { CSSProperties, FormEvent } from "react"
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react"
import { CHATGPT_SETTINGS_URL, type SignInErrorCode } from "../contract"
import {
  HIDDEN_REASON_KEYS,
  MODELS_ERROR_KEYS,
  SIGN_IN_ERROR_KEYS,
  STATE_KEYS,
  SUBSCRIPTION_NOTICE_KEYS,
} from "./config"
import type { SubscriptionSettingsController } from "./controller"
import { type FocusState, focusTarget } from "./focus"
import type { Translate } from "./types"

export interface SettingsPageProps {
  controller: SubscriptionSettingsController
  t: Translate
}

const sectionStyle: CSSProperties = {
  maxWidth: 680,
  width: "100%",
  boxSizing: "border-box",
  padding: "4px 0 32px",
  color: "var(--dsw-alias-label-primary)",
}

const headingStyle: CSSProperties = {
  margin: 0,
  fontSize: 18,
  fontWeight: 600,
  lineHeight: 1.4,
}

const introStyle: CSSProperties = {
  margin: "8px 0 0",
  color: "var(--dsw-alias-label-secondary)",
  fontSize: 13,
  lineHeight: 1.6,
  overflowWrap: "anywhere",
}

const hintStyle: CSSProperties = {
  margin: "10px 0 0",
  color: "var(--dsw-alias-label-tertiary)",
  fontSize: 12,
  lineHeight: 1.5,
  overflowWrap: "anywhere",
}

const errorStyle: CSSProperties = {
  margin: 0,
  color: "var(--dsw-alias-state-error-primary)",
  fontSize: 12,
  lineHeight: 1.5,
  overflowWrap: "anywhere",
}

const statusStyle: CSSProperties = {
  margin: "14px 0 0",
  padding: "8px 10px",
  borderRadius: 8,
  background: "var(--dsw-alias-bg-layer-1)",
  color: "var(--dsw-alias-label-secondary)",
  fontSize: 12,
  lineHeight: 1.6,
  overflowWrap: "anywhere",
}

const groupStyle: CSSProperties = {
  margin: "22px 0 0",
  paddingTop: 16,
  borderTop: "1px solid var(--dsw-alias-border-l2)",
}

const groupTitleStyle: CSSProperties = {
  margin: 0,
  fontSize: 14,
  fontWeight: 600,
}

const labelStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  marginTop: 14,
  fontSize: 13,
  fontWeight: 600,
}

const inputStyle: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "8px 10px",
  borderRadius: 8,
  border: "1px solid var(--dsw-alias-border-l2)",
  background: "var(--dsw-specific-input-major, var(--dsw-alias-bg-layer-1))",
  color: "inherit",
  font: "inherit",
}

const rowStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 8,
  marginTop: 12,
}

const buttonStyle: CSSProperties = {
  padding: "8px 12px",
  borderRadius: 8,
  border: "1px solid var(--dsw-alias-border-l2)",
  background: "var(--dsw-alias-bg-layer-1)",
  color: "inherit",
  font: "inherit",
  cursor: "pointer",
}

const linkStyle: CSSProperties = {
  display: "inline-block",
  marginTop: 12,
  color: "var(--dsw-alias-label-primary)",
  fontWeight: 600,
  overflowWrap: "anywhere",
}

const listStyle: CSSProperties = {
  margin: "10px 0 0",
  padding: 0,
  listStyle: "none",
  display: "flex",
  flexDirection: "column",
  gap: 6,
}

const listItemStyle: CSSProperties = {
  padding: "8px 10px",
  borderRadius: 8,
  background: "var(--dsw-alias-bg-layer-1)",
  fontSize: 13,
  overflowWrap: "anywhere",
}

const reasonStyle: CSSProperties = {
  marginLeft: 8,
  color: "var(--dsw-alias-label-tertiary)",
  fontSize: 12,
}

const FOCUS_STYLE = `
.dsh-chatgpt-subscription :focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}
`

function isCallbackError(code: SignInErrorCode | null): boolean {
  return (
    code === "callback-invalid" ||
    code === "state-mismatch" ||
    code === "registration-incomplete" ||
    code === "client-id-mismatch"
  )
}

export function SettingsPage({ controller, t }: SettingsPageProps) {
  const subscribe = useCallback(
    (listener: () => void) => controller.subscribe(listener),
    [controller],
  )
  const getSnapshot = useCallback(() => controller.getSnapshot(), [controller])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const status = snapshot.status
  const state = status?.state
  const busy = snapshot.busy
  const confirming = snapshot.confirmingSignOut

  const continueButtonRef = useRef<HTMLButtonElement>(null)
  const signOutButtonRef = useRef<HTMLButtonElement>(null)
  const confirmSignOutButtonRef = useRef<HTMLButtonElement>(null)
  const signedInStatusRef = useRef<HTMLParagraphElement>(null)
  const signInLinkRef = useRef<HTMLAnchorElement>(null)
  const statusRef = useRef<HTMLParagraphElement>(null)
  const callbackInputRef = useRef<HTMLInputElement>(null)
  const previousFocus = useRef<FocusState>({
    state,
    confirmingSignOut: confirming,
    completing: status?.completing ?? false,
  })

  useEffect(() => {
    const next: FocusState = {
      state,
      confirmingSignOut: confirming,
      completing: status?.completing ?? false,
    }
    const target = focusTarget(previousFocus.current, next)
    previousFocus.current = next
    if (target === "continue") continueButtonRef.current?.focus()
    else if (target === "sign-in-link") signInLinkRef.current?.focus()
    else if (target === "status") statusRef.current?.focus()
    else if (target === "confirm-sign-out") confirmSignOutButtonRef.current?.focus()
    else if (target === "sign-out") signOutButtonRef.current?.focus()
    else if (target === "signed-in-status") signedInStatusRef.current?.focus()
  }, [state, confirming, status?.completing])

  const submitCallback = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy || snapshot.callbackUrl.trim().length === 0) return
    void controller.submitCallback().then((submitted) => {
      if (!submitted) return
      const next = controller.getSnapshot().status
      if (
        next?.state === "signing-in" &&
        next.pending !== null &&
        isCallbackError(next.lastError)
      ) {
        callbackInputRef.current?.focus()
      }
    })
  }

  if (status === null) {
    return (
      <div className="dsh-chatgpt-subscription" style={sectionStyle}>
        <style>{FOCUS_STYLE}</style>
        <h2 style={headingStyle}>{t("title")}</h2>
        <p style={introStyle}>{t("description")}</p>
        {snapshot.loading ? (
          <p style={hintStyle}>{t("loading")}</p>
        ) : (
          <p style={errorStyle} role="alert">
            {snapshot.error ?? t("errorTransport")}
          </p>
        )}
      </div>
    )
  }

  const errorText = status.lastError === null ? null : t(SIGN_IN_ERROR_KEYS[status.lastError])
  const modelsErrorText =
    status.modelsError === null ? null : t(MODELS_ERROR_KEYS[status.modelsError])
  const pending = status.pending
  const callbackError =
    status.state === "signing-in" && pending !== null && isCallbackError(status.lastError)

  return (
    <div className="dsh-chatgpt-subscription" style={sectionStyle}>
      <style>{FOCUS_STYLE}</style>
      <h2 style={headingStyle}>{t("title")}</h2>
      <p style={introStyle}>{t("description")}</p>
      <p ref={statusRef} tabIndex={-1} style={statusStyle} role="status" aria-live="polite">
        {t(STATE_KEYS[status.state])}
        {status.completing ? ` — ${t("finishingSignIn")}` : null}
        {errorText === null ? null : (
          <>
            {" — "}
            <span id={callbackError ? "dsh-chatgpt-callback-error" : undefined} style={errorStyle}>
              {errorText}
            </span>
          </>
        )}
      </p>
      {snapshot.error === null ? null : (
        <p style={{ ...errorStyle, marginTop: 10 }} role="alert">
          {snapshot.error}
        </p>
      )}
      {status.notice === null ? null : (
        <p style={{ ...hintStyle, marginTop: 10 }} role="status">
          {t(SUBSCRIPTION_NOTICE_KEYS[status.notice])}{" "}
          <a href={CHATGPT_SETTINGS_URL} target="_blank" rel="noopener noreferrer">
            {t("openChatgptSettings")}
          </a>
        </p>
      )}

      {status.state === "signed-out" || status.state === "sign-in-expired" ? (
        <section style={groupStyle}>
          <p style={hintStyle}>{t("signedOutHint")}</p>
          <div style={rowStyle}>
            <button
              ref={continueButtonRef}
              type="button"
              style={buttonStyle}
              disabled={busy}
              onClick={() => void controller.startSignIn(status.hasSavedAccount ? "saved" : "new")}
            >
              {t("continueWithChatgpt")}
            </button>
            <button
              type="button"
              style={buttonStyle}
              disabled={busy}
              onClick={() => void controller.startSignIn("new")}
            >
              {t("useAnotherAccount")}
            </button>
            {status.state === "sign-in-expired" ? (
              <button
                type="button"
                style={buttonStyle}
                disabled={busy}
                onClick={() => void controller.signOut()}
              >
                {t("signOut")}
              </button>
            ) : null}
          </div>
        </section>
      ) : null}

      {status.state === "signing-in" ? (
        <section style={groupStyle}>
          {status.completing ? (
            <>
              <p style={hintStyle}>{t("finishingSignIn")}</p>
              <div style={rowStyle}>
                <button
                  type="button"
                  style={buttonStyle}
                  onClick={() => void controller.cancelSignIn()}
                >
                  {t("cancel")}
                </button>
              </div>
            </>
          ) : pending === null ? (
            <div style={rowStyle}>
              <button
                type="button"
                style={buttonStyle}
                onClick={() => void controller.cancelSignIn()}
              >
                {t("cancel")}
              </button>
            </div>
          ) : (
            <>
              <a
                ref={signInLinkRef}
                href={pending.authorizeUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={linkStyle}
              >
                {t("openSignInPage")}
              </a>
              {pending.listening ? null : <p style={hintStyle}>{t("listenerUnavailable")}</p>}
              <p style={hintStyle}>{t("otherDeviceHint")}</p>
              <form onSubmit={submitCallback}>
                <label style={labelStyle} htmlFor="dsh-chatgpt-callback-url">
                  <span>{t("callbackLabel")}</span>
                </label>
                <input
                  ref={callbackInputRef}
                  id="dsh-chatgpt-callback-url"
                  type="text"
                  inputMode="url"
                  readOnly={busy}
                  aria-invalid={callbackError ? true : undefined}
                  aria-describedby={callbackError ? "dsh-chatgpt-callback-error" : undefined}
                  spellCheck={false}
                  autoComplete="off"
                  value={snapshot.callbackUrl}
                  placeholder={t("callbackPlaceholder")}
                  style={{ ...inputStyle, marginTop: 6 }}
                  onChange={(event) => controller.setCallbackUrl(event.target.value)}
                />
                <div style={rowStyle}>
                  <button
                    type="submit"
                    style={buttonStyle}
                    disabled={busy || snapshot.callbackUrl.trim().length === 0}
                  >
                    {t("submitCallback")}
                  </button>
                  <button
                    type="button"
                    style={buttonStyle}
                    onClick={() => void controller.cancelSignIn()}
                  >
                    {t("cancel")}
                  </button>
                </div>
              </form>
            </>
          )}
        </section>
      ) : null}

      {status.state === "signed-in" ? (
        <>
          <section style={groupStyle}>
            <p ref={signedInStatusRef} tabIndex={-1} style={hintStyle}>
              {status.email === null
                ? t("statusSignedIn")
                : t("signedInAs", { email: status.email })}
            </p>
            <h3 style={{ ...groupTitleStyle, marginTop: 18 }}>{t("models")}</h3>
            <div style={rowStyle}>
              <button
                type="button"
                style={buttonStyle}
                disabled={busy || snapshot.refreshing}
                onClick={() => void controller.refreshModels()}
              >
                {snapshot.refreshing ? t("refreshingModels") : t("refreshModels")}
              </button>
            </div>
            {modelsErrorText === null ? null : (
              <p style={{ ...errorStyle, marginTop: 10 }} role="alert">
                {modelsErrorText}
              </p>
            )}
            {status.models.length === 0 ? (
              <p style={hintStyle}>{t("noModels")}</p>
            ) : (
              <ul style={listStyle}>
                {status.models.map((model) => (
                  <li key={model.id} style={listItemStyle}>
                    {model.name}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {status.hiddenModels.length === 0 ? null : (
            <section style={groupStyle}>
              <h3 style={groupTitleStyle}>{t("hiddenModels")}</h3>
              <ul style={listStyle}>
                {status.hiddenModels.map((model) => (
                  <li key={model.id} style={listItemStyle}>
                    {model.name}
                    <span style={reasonStyle}>{t(HIDDEN_REASON_KEYS[model.reason])}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section style={groupStyle}>
            {confirming ? (
              <>
                <p style={hintStyle}>{t("signOutConfirm")}</p>
                <div style={rowStyle}>
                  <button
                    ref={confirmSignOutButtonRef}
                    type="button"
                    style={buttonStyle}
                    disabled={busy}
                    onClick={() => void controller.signOut()}
                  >
                    {t("confirmSignOut")}
                  </button>
                  <button
                    type="button"
                    style={buttonStyle}
                    disabled={busy}
                    onClick={() => controller.cancelSignOut()}
                  >
                    {t("keepSignedIn")}
                  </button>
                </div>
              </>
            ) : (
              <div style={rowStyle}>
                <button
                  ref={signOutButtonRef}
                  type="button"
                  style={buttonStyle}
                  disabled={busy}
                  onClick={() => controller.requestSignOut()}
                >
                  {t("signOut")}
                </button>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  )
}
