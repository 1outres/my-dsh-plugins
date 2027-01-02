import { describe, expect, it } from "vitest"
import {
  HIDDEN_REASON_KEYS,
  MODELS_ERROR_KEYS,
  SIGN_IN_ERROR_KEYS,
  STATE_KEYS,
  SUBSCRIPTION_NOTICE_KEYS,
} from "../../src/client/config"
import { en, ja, zh } from "../../src/client/i18n"
import {
  type HiddenModelReason,
  MODELS_ERROR_CODES,
  SIGN_IN_ERROR_CODES,
  type SignInErrorCode,
  type SubscriptionState,
} from "../../src/contract"

const dictionaries = { en, ja, zh }

const signInErrorText: Record<
  SignInErrorCode,
  { key: string; en: string; ja: string; zh: string }
> = {
  "invalid-request": {
    key: "errorInvalidRequest",
    en: "The request was not valid.",
    ja: "リクエストが正しくありません。",
    zh: "请求无效。",
  },
  "no-saved-account": {
    key: "errorNoSavedAccount",
    en: "There is no saved ChatGPT account to continue with. Use another account.",
    ja: "続けるための保存済み ChatGPT アカウントがありません。別のアカウントを使ってください。",
    zh: "没有可继续使用的已保存 ChatGPT 账号。请使用其他账号。",
  },
  "no-pending-sign-in": {
    key: "errorNoPendingSignIn",
    en: "There is no sign-in in progress.",
    ja: "進行中のサインインがありません。",
    zh: "当前没有进行中的登录。",
  },
  "attempt-expired": {
    key: "errorAttemptExpired",
    en: "The sign-in attempt expired. Start again.",
    ja: "サインインの有効期限が切れました。もう一度始めてください。",
    zh: "登录尝试已过期。请重新开始。",
  },
  "callback-invalid": {
    key: "errorCallbackInvalid",
    en: "That is not the full callback URL from the sign-in page.",
    ja: "サインインページの完全なコールバック URL ではありません。",
    zh: "这不是登录页面返回的完整回调 URL。",
  },
  "state-mismatch": {
    key: "errorStateMismatch",
    en: "The callback URL does not belong to this sign-in attempt.",
    ja: "このコールバック URL は、現在のサインインのものではありません。",
    zh: "此回调 URL 不属于当前的登录尝试。",
  },
  "authorization-denied": {
    key: "errorAuthorizationDenied",
    en: "ChatGPT sign-in was not approved.",
    ja: "ChatGPT のサインインが承認されませんでした。",
    zh: "ChatGPT 登录未获批准。",
  },
  "registration-incomplete": {
    key: "errorRegistrationIncomplete",
    en: "ChatGPT did not return a client id for the new registration.",
    ja: "ChatGPT から新しい登録のクライアント ID が返りませんでした。",
    zh: "ChatGPT 没有返回新注册的客户端 ID。",
  },
  "client-id-mismatch": {
    key: "errorClientIdMismatch",
    en: "The callback belongs to another ChatGPT registration.",
    ja: "このコールバックは、別の ChatGPT 登録のものです。",
    zh: "此回调属于另一个 ChatGPT 注册。",
  },
  "account-mismatch": {
    key: "errorAccountMismatch",
    en: "The signed-in ChatGPT account is not the saved account.",
    ja: "サインインした ChatGPT アカウントは、保存済みのアカウントと一致しません。",
    zh: "登录的 ChatGPT 账号与保存的账号不一致。",
  },
  "token-exchange-failed": {
    key: "errorTokenExchangeFailed",
    en: "ChatGPT did not issue tokens. Start the sign-in again.",
    ja: "ChatGPT がトークンを発行しませんでした。サインインをもう一度始めてください。",
    zh: "ChatGPT 没有发放令牌。请重新开始登录。",
  },
  "invalid-id-token": {
    key: "errorInvalidIdToken",
    en: "ChatGPT returned an identity token that could not be verified.",
    ja: "ChatGPT が返した ID トークンを検証できませんでした。",
    zh: "无法验证 ChatGPT 返回的身份令牌。",
  },
  "plan-not-granted": {
    key: "errorPlanNotGranted",
    en: "ChatGPT plan usage was not granted. Sign in again and allow it.",
    ja: "ChatGPT プランの利用が許可されませんでした。もう一度サインインして、利用を許可してください。",
    zh: "未获得 ChatGPT 套餐使用权限。请重新登录并允许。",
  },
  "storage-failed": {
    key: "errorStorageFailed",
    en: "The Host could not read or save the sign-in state.",
    ja: "ホストがサインインの状態を読み書きできませんでした。",
    zh: "主机无法读取或保存登录状态。",
  },
  "sign-in-failed": {
    key: "errorSignInFailed",
    en: "The sign-in failed.",
    ja: "サインインに失敗しました。",
    zh: "登录失败。",
  },
  "stored-sign-in-invalid": {
    key: "errorStoredSignInInvalid",
    en: "The saved ChatGPT sign-in is invalid. Sign in again or sign out.",
    ja: "保存された ChatGPT のサインインが無効です。もう一度サインインするか、サインアウトしてください。",
    zh: "保存的 ChatGPT 登录无效。请重新登录或退出登录。",
  },
}

const stateText: Record<SubscriptionState, { key: string; en: string }> = {
  "signed-out": { key: "statusSignedOut", en: "Not signed in" },
  "signing-in": { key: "statusSigningIn", en: "Signing in" },
  "signed-in": { key: "statusSignedIn", en: "Signed in" },
  "sign-in-expired": { key: "statusSignInExpired", en: "Sign-in expired" },
}

const hiddenReasonText: Record<HiddenModelReason, { key: string; en: string }> = {
  "unknown-context-window": {
    key: "hiddenUnknownContextWindow",
    en: "Unknown context window",
  },
  "unknown-reasoning-levels": {
    key: "hiddenUnknownReasoningLevels",
    en: "Unknown reasoning levels",
  },
}

describe("ChatGPT subscription dictionaries", () => {
  it("translate the same keys in en, ja and zh", () => {
    const keys = Object.keys(en).sort()
    expect(Object.keys(ja).sort()).toEqual(keys)
    expect(Object.keys(zh).sort()).toEqual(keys)
    for (const dictionary of Object.values(dictionaries)) {
      for (const value of Object.values(dictionary)) {
        expect(value.trim().length).toBeGreaterThan(0)
      }
    }
  })

  it("maps every sign-in error code to its own text", () => {
    expect(Object.keys(SIGN_IN_ERROR_KEYS).sort()).toEqual([...SIGN_IN_ERROR_CODES].sort())
    for (const code of SIGN_IN_ERROR_CODES) {
      const expected = signInErrorText[code]
      expect(SIGN_IN_ERROR_KEYS[code]).toBe(expected.key)
      expect(en[expected.key]).toBe(expected.en)
      expect(ja[expected.key]).toBe(expected.ja)
      expect(zh[expected.key]).toBe(expected.zh)
    }
  })

  it("maps every models error code to its own text", () => {
    expect(Object.keys(MODELS_ERROR_KEYS).sort()).toEqual([...MODELS_ERROR_CODES].sort())
    expect(MODELS_ERROR_KEYS["models-refresh-failed"]).toBe("errorModelsRefreshFailed")
    expect(en.errorModelsRefreshFailed).toBe(
      "The model list could not be refreshed. The last list is still shown.",
    )
    expect(ja.errorModelsRefreshFailed).toBe(
      "モデル一覧を更新できませんでした。前の一覧を表示しています。",
    )
  })

  it("maps every hidden model reason to its own text", () => {
    for (const [reason, expected] of Object.entries(hiddenReasonText)) {
      const typed = reason as HiddenModelReason
      expect(HIDDEN_REASON_KEYS[typed]).toBe(expected.key)
      expect(en[expected.key]).toBe(expected.en)
      expect(ja[expected.key]).toBeTruthy()
      expect(zh[expected.key]).toBeTruthy()
    }
  })

  it("maps every subscription state to its own text", () => {
    for (const [state, expected] of Object.entries(stateText)) {
      const typed = state as SubscriptionState
      expect(STATE_KEYS[typed]).toBe(expected.key)
      expect(en[expected.key]).toBe(expected.en)
      expect(ja[expected.key]).toBeTruthy()
      expect(zh[expected.key]).toBeTruthy()
    }
  })

  it("has the completing label in every language", () => {
    expect(en.finishingSignIn).toBe("Finishing sign-in…")
    expect(ja.finishingSignIn).toBe("サインインを完了しています…")
    expect(zh.finishingSignIn).toBe("正在完成登录…")
  })

  it("does not use the English word Session in Japanese", () => {
    expect(JSON.stringify(ja)).not.toMatch(/\bSession\b/u)
  })

  it("uses the requested Japanese wording for the other device hint", () => {
    expect(ja.otherDeviceHint).toContain("別の端末では、ページが開けなくても正常です。")
    expect(ja.listenerUnavailable).toBe(
      "ローカルでコールバックを受け取れません。サインインページを開き、コールバック URL を下に貼り付けてください。",
    )
    expect(JSON.stringify(ja)).not.toContain("サインイン試行")
  })

  it("maps the revocation notice to its text in every language", () => {
    expect(SUBSCRIPTION_NOTICE_KEYS["revocation-unconfirmed"]).toBe("noticeRevocationUnconfirmed")
    expect(en.noticeRevocationUnconfirmed).toBe(
      "Remote sign-out was not confirmed. Disconnect the app in ChatGPT Settings.",
    )
    expect(ja.noticeRevocationUnconfirmed).toBe(
      "リモートでのサインアウトを確認できませんでした。ChatGPT の設定でアプリを切断してください。",
    )
    expect(zh.noticeRevocationUnconfirmed).toBe(
      "未能确认远程退出登录。请在 ChatGPT 设置中断开此应用。",
    )
  })
})
