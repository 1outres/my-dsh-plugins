import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { en, ja, zh } from "../src/client/i18n"

interface DisplayMeta {
  meta: { title: string; description: string }
}

function load(language: string): DisplayMeta {
  const url = new URL(`../locale/${language}.json`, import.meta.url)
  return JSON.parse(readFileSync(url, "utf8")) as DisplayMeta
}

describe("display locale files", () => {
  it("name the plugin and describe it in every language", () => {
    expect(load("en").meta.title).toBe("ChatGPT usage")
    expect(load("en").meta.description).toContain("Codex CLI")
    expect(load("ja").meta.title).toBe("ChatGPT の使用量")
    expect(load("ja").meta.description).toContain("Codex CLI")
    expect(load("zh").meta.title).toBe("ChatGPT 用量")
    expect(load("zh").meta.description).toContain("Codex CLI")
  })
})

describe("runtime dictionaries", () => {
  it("translate the same keys in every language", () => {
    const keys = Object.keys(en).sort()
    expect(Object.keys(ja).sort()).toEqual(keys)
    expect(Object.keys(zh).sort()).toEqual(keys)
  })

  it("warn that the Codex and ChatGPT accounts differ", () => {
    expect(en.accountMismatch).toContain("{codexEmail}")
    expect(en.accountMismatch).toContain("{chatgptEmail}")
    expect(en.accountMismatch).toContain("Usage comes from the Codex account")
    expect(ja.accountMismatch).toContain("Codex のアカウントから取得")
    expect(zh.accountMismatch).toContain("用量来自 Codex 账号")
  })

  it("explain the second login and the private storage", () => {
    expect(en["settings.description1"]).toContain("cannot read plan usage")
    expect(en["settings.description2"]).toContain("may allow more")
    expect(en["settings.storage"]).toContain("~/.codex")
    expect(en["settings.storage"]).toContain("file credential store")
    expect(ja["settings.description1"]).toContain("使用量を読み取れません")
    expect(ja["settings.storage"]).toContain("~/.codex")
    expect(ja["settings.storage"]).toContain("キーリング")
    expect(zh["settings.description1"]).toContain("无法读取套餐用量")
  })

  it("names the settings section and the missing Codex guidance", () => {
    expect(en["settings.nav"]).toBe("ChatGPT usage")
    expect(ja["settings.nav"]).toBe("ChatGPT の使用量")
    expect(zh["settings.nav"]).toBe("ChatGPT 用量")
    expect(en["settings.codexMissing"]).toContain("PATH")
    expect(en["settings.codexMissing"]).toContain("command")
    expect(ja["settings.codexMissing"]).toContain("PATH")
    expect(zh["settings.codexMissing"]).toContain("PATH")
  })

  it("has a loading state and a waiting-for-code text in every language", () => {
    expect(en["state.loading"]).toBe("Loading ChatGPT usage…")
    expect(ja["state.loading"]).toBe("ChatGPT の使用量を読み込んでいます…")
    expect(zh["state.loading"]).toBe("正在加载 ChatGPT 用量…")
    expect(en["settings.signingInWaiting"]).toBe("Waiting for the Codex sign-in code…")
    expect(ja["settings.signingInWaiting"]).toBe("Codex のサインインコードを待っています…")
    expect(zh["settings.signingInWaiting"]).toBe("正在等待 Codex 登录代码…")
  })

  it("has a specific copy failure and a short last-minute countdown", () => {
    expect(en["settings.copyFailed"]).not.toBe(en["settings.actionFailed"])
    expect(en["settings.copyFailed"]).toContain("copy the code")
    expect(ja["settings.copyFailed"]).toContain("コードをコピーできませんでした")
    expect(zh["settings.copyFailed"]).toContain("无法复制代码")
    expect(en["time.lessThanMinute"]).toBe("less than a minute")
    expect(ja["time.lessThanMinute"]).toBe("1分未満")
    expect(zh["time.lessThanMinute"]).toBe("不到 1 分钟")
  })

  it("does not tell the user in Settings to go to Settings", () => {
    expect(en["settings.state.signedOut"]).toBe("Codex is not signed in.")
    expect(en["settings.state.signingIn"]).toBe("Signing in to Codex.")
    expect(ja["settings.state.signedOut"]).toBe("Codex にサインインしていません。")
    expect(ja["settings.state.signingIn"]).toBe("Codex へのサインインを待っています。")
    expect(zh["settings.state.signedOut"]).toBe("Codex 未登录。")
    expect(zh["settings.state.signingIn"]).toBe("正在登录 Codex。")
    expect(en["settings.state.codexNotFound"]).toBe("The Codex CLI was not found.")
    expect(ja["settings.state.codexNotFound"]).toBe("Codex CLI が見つかりません。")
    expect(zh["settings.state.codexNotFound"]).toBe("找不到 Codex CLI。")
    expect(en["settings.checkAgain"]).toBe("Check again")
    expect(ja["settings.checkAgain"]).toBe("再確認")
    expect(zh["settings.checkAgain"]).toBe("再次检查")
  })

  it("does not read the Japanese signing-in status as already signed in", () => {
    expect(ja["state.signingIn"]).toContain("Codex へのサインインを待っています")
    expect(ja["state.signingIn"]).not.toContain("サインインしています")
    expect(ja["settings.state.signingIn"]).not.toContain("サインインしています")
    expect(ja["settings.pendingTitle"]).not.toContain("サインインしています")
    expect(ja.accountMismatch).toContain("ChatGPT サブスクリプションには")
    expect(ja["settings.codeExpires"]).toContain("あと")
  })

  it("does not write Session in Japanese", () => {
    expect(JSON.stringify(ja)).not.toMatch(/\bSession\b/u)
  })
})
