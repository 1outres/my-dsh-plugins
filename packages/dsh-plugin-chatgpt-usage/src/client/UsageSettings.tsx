import type { CSSProperties } from "react"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { copyText } from "./clipboard"
import { ERROR_KEYS, NOTICE_KEYS, SETTINGS_STATE_KEYS } from "./config"
import { focusTarget, type SettingsFocusState } from "./focus"
import { formatCountdown } from "./format"
import type { Translate, UsageActionResult, UsageBridge } from "./types"

export interface UsageSettingsProps {
  bridge: UsageBridge
  t: Translate
  now?: number
  defaultConfirmingSignOut?: boolean
}

const sectionStyle: CSSProperties = {
  maxWidth: 680,
  width: "100%",
  boxSizing: "border-box",
  minWidth: 0,
  padding: "4px 0 32px",
  color: "var(--dsw-alias-label-primary)",
}

const headingStyle: CSSProperties = {
  margin: 0,
  fontSize: 18,
  fontWeight: 600,
  lineHeight: 1.4,
  overflowWrap: "anywhere",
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

const warningStyle: CSSProperties = {
  margin: "10px 0 0",
  color: "var(--dsw-alias-state-warn-primary)",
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
  minWidth: 0,
}

const groupTitleStyle: CSSProperties = {
  margin: 0,
  fontSize: 14,
  fontWeight: 600,
  overflowWrap: "anywhere",
}

const rowStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 8,
  marginTop: 12,
  minWidth: 0,
}

const buttonStyle: CSSProperties = {
  maxWidth: "100%",
  padding: "8px 12px",
  borderRadius: 8,
  border: "1px solid var(--dsw-alias-border-l2)",
  background: "var(--dsw-alias-bg-layer-1)",
  color: "inherit",
  font: "inherit",
  cursor: "pointer",
  overflowWrap: "anywhere",
}

const linkStyle: CSSProperties = {
  display: "inline-block",
  marginTop: 12,
  color: "var(--dsw-alias-label-primary)",
  fontWeight: 600,
  overflowWrap: "anywhere",
}

const codeRowStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 8,
  marginTop: 10,
  minWidth: 0,
}

const codeLabelStyle: CSSProperties = {
  color: "var(--dsw-alias-label-secondary)",
  fontSize: 12,
}

const codeStyle: CSSProperties = {
  boxSizing: "border-box",
  maxWidth: "100%",
  minWidth: 0,
  padding: "6px 10px",
  borderRadius: 8,
  border: "none",
  background: "var(--dsw-alias-bg-layer-1)",
  color: "inherit",
  fontFamily: "var(--ds-font-family-code, monospace)",
  fontSize: 16,
  letterSpacing: "0.08em",
  overflowWrap: "anywhere",
}

const accountListStyle: CSSProperties = {
  margin: "10px 0 0",
  padding: 0,
  listStyle: "none",
  display: "flex",
  flexDirection: "column",
  gap: 6,
  minWidth: 0,
}

const accountItemStyle: CSSProperties = {
  minWidth: 0,
  padding: "8px 10px",
  borderRadius: 8,
  background: "var(--dsw-alias-bg-layer-1)",
  fontSize: 13,
  overflowWrap: "anywhere",
}

const accountLabelStyle: CSSProperties = {
  color: "var(--dsw-alias-label-secondary)",
  fontSize: 12,
}

const accountValueStyle: CSSProperties = {
  marginTop: 2,
  color: "var(--dsw-alias-label-primary)",
}

const visuallyHiddenStyle: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
}

export function UsageSettings({
  bridge,
  t,
  now,
  defaultConfirmingSignOut = false,
}: UsageSettingsProps): React.JSX.Element {
  const state = useSyncExternalStore(
    bridge.store.subscribe,
    bridge.store.getSnapshot,
    bridge.store.getSnapshot,
  )
  const [clock, setClock] = useState(() => Date.now())
  const [confirmingSignOut, setConfirmingSignOut] = useState(defaultConfirmingSignOut)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [copiedCode, setCopiedCode] = useState<string | null>(null)
  const settingsRef = useRef<HTMLDivElement>(null)
  const statusRef = useRef<HTMLParagraphElement>(null)
  const waitingRef = useRef<HTMLParagraphElement>(null)
  const signInLinkRef = useRef<HTMLAnchorElement>(null)
  const signInButtonRef = useRef<HTMLButtonElement>(null)
  const signOutButtonRef = useRef<HTMLButtonElement>(null)
  const confirmSignOutButtonRef = useRef<HTMLButtonElement>(null)
  const lastFocusedRef = useRef<HTMLElement | null>(null)
  const loginEndedRef = useRef(false)
  const previousFocus = useRef<SettingsFocusState>({
    state: undefined,
    pendingLogin: false,
    confirmingSignOut: defaultConfirmingSignOut,
    lastLoginError: null,
  })
  const status = state.status
  const current = now ?? clock
  const pendingCode = status?.pendingLogin?.userCode
  const copied = pendingCode !== undefined && copiedCode === pendingCode
  const statusState = status?.state
  const hasPendingLogin = status?.pendingLogin !== null && status?.pendingLogin !== undefined
  const lastLoginError = status?.lastLoginError ?? null
  const showSignInSection = statusState !== "codex-not-found" && statusState !== "codex-unsupported"

  useEffect(() => {
    if (now !== undefined) return
    const timer = setInterval(() => setClock(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [now])

  useEffect(() => {
    if (typeof document === "undefined") return
    const onFocusIn = (event: FocusEvent): void => {
      const root = settingsRef.current
      if (root !== null && event.target instanceof Node && root.contains(event.target)) {
        lastFocusedRef.current = event.target instanceof HTMLElement ? event.target : null
      } else {
        lastFocusedRef.current = null
      }
    }
    document.addEventListener("focusin", onFocusIn)
    return () => document.removeEventListener("focusin", onFocusIn)
  }, [])

  useEffect(() => {
    const previous = previousFocus.current
    const next: SettingsFocusState = {
      state: statusState,
      pendingLogin: hasPendingLogin,
      confirmingSignOut,
      lastLoginError,
    }
    const target = focusTarget(previous, next)
    previousFocus.current = next
    if (previous.state === "signing-in" && next.state === "loading") {
      loginEndedRef.current = true
    }
    const loginRead =
      previous.state === "loading" && next.state === "signed-out" && loginEndedRef.current
    if (previous.state === "loading" && next.state !== "loading") {
      loginEndedRef.current = false
    }
    if (target === undefined || typeof document === "undefined") return
    const last = lastFocusedRef.current
    const lost = last !== null && !last.isConnected
    const active = document.activeElement
    const onStatus = active === statusRef.current
    if (!lost && !(loginRead && (onStatus || active === document.body))) return
    const element =
      target === "waiting"
        ? waitingRef.current
        : target === "sign-in-link"
          ? signInLinkRef.current
          : target === "status"
            ? statusRef.current
            : target === "sign-in"
              ? signInButtonRef.current
              : target === "confirm-sign-out"
                ? confirmSignOutButtonRef.current
                : signOutButtonRef.current
    if (element === null) return
    element.focus()
    lastFocusedRef.current = element
  }, [statusState, hasPendingLogin, confirmingSignOut, lastLoginError])

  const run = (action: () => Promise<UsageActionResult>): void => {
    if (busy) return
    setBusy(true)
    setActionError(null)
    void action()
      .then((result) => {
        if (!result.ok) {
          setActionError(result.message === "" ? t("settings.actionFailed") : result.message)
        }
      })
      .finally(() => {
        setBusy(false)
      })
  }

  const startLogin = (): void => {
    if (busy) return
    setActionError(null)
    void bridge.startLogin().then((result) => {
      if (!result.ok) {
        setActionError(result.message === "" ? t("settings.actionFailed") : result.message)
      }
    })
  }

  const copyCode = (code: string): void => {
    if (busy) return
    void copyText(code).then(
      (copiedText) => {
        if (!copiedText) {
          setCopiedCode(null)
          setActionError(t("settings.copyFailed"))
          return
        }
        setCopiedCode(code)
        setActionError(null)
      },
      () => {
        setCopiedCode(null)
        setActionError(t("settings.copyFailed"))
      },
    )
  }

  return (
    <div className="dsh-gu-settings" style={sectionStyle} ref={settingsRef}>
      <h2 style={headingStyle}>{t("settings.title")}</h2>
      <p style={introStyle}>{t("settings.description1")}</p>
      <p style={introStyle}>{t("settings.description2")}</p>
      <p style={hintStyle}>{t("settings.storage")}</p>
      {status === null ? (
        <>
          <p style={hintStyle}>{t("loading")}</p>
          {actionError === null ? null : (
            <p style={{ ...errorStyle, marginTop: 10 }} role="alert">
              {actionError}
            </p>
          )}
        </>
      ) : (
        <>
          <p ref={statusRef} tabIndex={-1} style={statusStyle} role="status" aria-live="polite">
            {t(SETTINGS_STATE_KEYS[status.state])}
          </p>
          {status.lastReadError === null ? null : (
            <p style={{ ...errorStyle, marginTop: 10 }} role="alert" data-error="read">
              {t(ERROR_KEYS[status.lastReadError])}
            </p>
          )}
          {showSignInSection || status.lastLoginError === null ? null : (
            <p style={{ ...errorStyle, marginTop: 10 }} role="alert" data-error="login">
              {t(ERROR_KEYS[status.lastLoginError])}
            </p>
          )}
          {status.notice === null ? null : (
            <p style={{ ...hintStyle, marginTop: 10 }} role="status">
              {t(NOTICE_KEYS[status.notice])}
            </p>
          )}
          {status.accountMismatch ? (
            <p style={warningStyle} role="status">
              {t("accountMismatch", {
                codexEmail: status.codexEmail ?? t("value.unknown"),
                chatgptEmail: status.chatgptEmail ?? t("value.unknown"),
              })}
            </p>
          ) : null}
          {actionError === null ? null : (
            <p style={{ ...errorStyle, marginTop: 10 }} role="alert">
              {actionError}
            </p>
          )}

          <section style={groupStyle}>
            <h3 style={groupTitleStyle}>{t("settings.accounts")}</h3>
            <div style={accountListStyle}>
              <div style={accountItemStyle}>
                <div style={accountLabelStyle}>{t("settings.codexEmail")}</div>
                <div style={accountValueStyle}>{status.codexEmail ?? t("settings.notKnown")}</div>
              </div>
              <div style={accountItemStyle}>
                <div style={accountLabelStyle}>{t("settings.chatgptEmail")}</div>
                <div style={accountValueStyle}>{status.chatgptEmail ?? t("settings.notKnown")}</div>
              </div>
            </div>
          </section>

          {status.state === "codex-not-found" ? (
            <section style={groupStyle}>
              <p style={hintStyle}>{t("settings.codexMissing")}</p>
              <div style={rowStyle}>
                <button
                  type="button"
                  style={buttonStyle}
                  aria-disabled={busy}
                  onClick={() => run(() => bridge.refresh())}
                >
                  {t("settings.checkAgain")}
                </button>
              </div>
            </section>
          ) : null}
          {status.state === "codex-unsupported" ? (
            <section style={groupStyle}>
              <p style={hintStyle}>{t("settings.codexUnsupported")}</p>
            </section>
          ) : null}

          {showSignInSection ? (
            <section style={groupStyle}>
              {status.lastLoginError === null ? null : (
                <p style={{ ...errorStyle, marginTop: 10 }} role="alert" data-error="login">
                  {t(ERROR_KEYS[status.lastLoginError])}
                </p>
              )}
              {status.pendingLogin === null ? (
                status.state === "signing-in" ? (
                  <>
                    <h3 style={groupTitleStyle}>{t("settings.pendingTitle")}</h3>
                    <p ref={waitingRef} tabIndex={-1} style={hintStyle} role="status">
                      {t("settings.signingInWaiting")}
                    </p>
                    <div style={rowStyle}>
                      <button
                        type="button"
                        style={buttonStyle}
                        aria-disabled={busy}
                        onClick={() => run(() => bridge.cancelLogin())}
                      >
                        {t("settings.cancelSignIn")}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <h3 style={groupTitleStyle}>{t("settings.signInTitle")}</h3>
                    <p style={hintStyle}>{t("settings.signInHint")}</p>
                    <div style={rowStyle}>
                      <button
                        ref={signInButtonRef}
                        type="button"
                        style={buttonStyle}
                        aria-disabled={busy}
                        onClick={startLogin}
                      >
                        {t("settings.signIn")}
                      </button>
                    </div>
                  </>
                )
              ) : (
                <>
                  <h3 style={groupTitleStyle}>{t("settings.pendingTitle")}</h3>
                  <a
                    ref={signInLinkRef}
                    style={linkStyle}
                    href={status.pendingLogin.verificationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t("openSignInPage")}
                  </a>
                  <div style={codeRowStyle}>
                    <span style={codeLabelStyle}>{t("settings.code")}</span>
                    <input
                      type="text"
                      readOnly
                      value={status.pendingLogin.userCode}
                      aria-label={t("settings.code")}
                      onClick={(event) => event.currentTarget.select()}
                      onFocus={(event) => event.currentTarget.select()}
                      style={codeStyle}
                    />
                    <button
                      type="button"
                      style={buttonStyle}
                      aria-disabled={busy}
                      aria-label={t("copyCode")}
                      onClick={() => copyCode(status.pendingLogin?.userCode ?? "")}
                    >
                      {copied ? t("copied") : t("copyCode")}
                    </button>
                  </div>
                  <p style={hintStyle} role="status">
                    {status.pendingLogin.expiresAt > current
                      ? t("settings.codeExpires", {
                          time: formatCountdown(status.pendingLogin.expiresAt - current, t),
                        })
                      : t("settings.codeExpired")}
                  </p>
                  <span role="status" aria-live="polite" style={visuallyHiddenStyle}>
                    {copied ? t("copied") : ""}
                  </span>
                  <div style={rowStyle}>
                    <button
                      type="button"
                      style={buttonStyle}
                      aria-disabled={busy}
                      onClick={() => run(() => bridge.cancelLogin())}
                    >
                      {t("settings.cancelSignIn")}
                    </button>
                  </div>
                </>
              )}
            </section>
          ) : null}

          {status.codexAccount === "signed-out" ? null : (
            <section style={groupStyle}>
              {confirmingSignOut ? (
                <>
                  <p style={hintStyle}>{t("settings.signOutConfirm")}</p>
                  <div style={rowStyle}>
                    <button
                      ref={confirmSignOutButtonRef}
                      type="button"
                      style={buttonStyle}
                      aria-disabled={busy}
                      onClick={() => {
                        if (busy) return
                        setConfirmingSignOut(false)
                        run(() => bridge.logout())
                      }}
                    >
                      {t("settings.confirmSignOut")}
                    </button>
                    <button
                      type="button"
                      style={buttonStyle}
                      aria-disabled={busy}
                      onClick={() => {
                        if (busy) return
                        setConfirmingSignOut(false)
                      }}
                    >
                      {t("settings.keepSignedIn")}
                    </button>
                  </div>
                </>
              ) : (
                <div style={rowStyle}>
                  <button
                    ref={signOutButtonRef}
                    type="button"
                    style={buttonStyle}
                    aria-disabled={busy}
                    onClick={() => {
                      if (busy) return
                      setConfirmingSignOut(true)
                    }}
                  >
                    {t("settings.signOut")}
                  </button>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  )
}
