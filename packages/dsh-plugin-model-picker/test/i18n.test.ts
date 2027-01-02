import { describe, expect, it } from "vitest"
import { en, ja, zh } from "../src/client/i18n"

describe("model picker dictionaries", () => {
  it("translates the same keys in every language", () => {
    const keys = Object.keys(en).sort()
    expect(Object.keys(ja).sort()).toEqual(keys)
    expect(Object.keys(zh).sort()).toEqual(keys)
  })

  it("uses the plan-limit warning in every language", () => {
    expect(en["fast.description"]).toBe("Faster answers, but your plan limit is used up sooner.")
    expect(ja["fast.description"]).toBe(
      "応答が速くなりますが、プランの利用枠の消費も早くなります。",
    )
    expect(zh["fast.description"]).toBe("回答更快，但你的套餐额度会更快用完。")
    expect(en["fast.saved"]).toBe(
      "The setting is saved for this session and stays after DSH restarts.",
    )
    expect(ja["fast.saved"]).toBe("設定はセッションごとに保存され、DSH を再起動しても残ります。")
    expect(zh["fast.saved"]).toBe("设置按会话保存，DSH 重启后仍会保留。")
  })
})
