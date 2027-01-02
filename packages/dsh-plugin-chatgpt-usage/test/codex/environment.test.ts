import { describe, expect, it } from "vitest"
import { codexChildEnvironment } from "../../src/host/codex/environment"

const REMOVED = [
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
  "CODEX_ACCESS_TOKEN",
  "OPENAI_BASE_URL",
  "OPENAI_API_BASE",
  "CODEX_AUTHAPI_BASE_URL",
  "CODEX_REFRESH_TOKEN_URL_OVERRIDE",
  "CODEX_REVOKE_TOKEN_URL_OVERRIDE",
  "CODEX_APP_SERVER_LOGIN_CLIENT_ID",
  "OPENAI_ORG_ID",
  "OPENAI_PROJECT_ID",
  "AZURE_OPENAI_API_KEY",
  "OPENAI_FEDERATION_RULE_ID",
  "OPENAI_IDENTITY_TOKEN_FILE",
  "OPENAI_IDENTITY_TOKEN_SOURCE",
  "OPENAI_SPIFFE_AUDIENCE",
  "OPENAI_SPIFFE_ID",
  "OPENAI_WORKLOAD_IDENTITY_CONTEXT",
  "CODEX_OSS_BASE_URL",
  "CODEX_OSS_PORT",
  "CHATGPT_BASE_URL",
  "CODEX_SANDBOX",
]

describe("codexChildEnvironment", () => {
  it("points Codex at the private home and removes account and base URL overrides", () => {
    const ambient: NodeJS.ProcessEnv = {
      PATH: "/bin",
      HOME: "/home/user",
      UNRELATED: "keep",
      CODEX_HOME: "/home/user/.codex",
      ...Object.fromEntries(REMOVED.map((name) => [name, "ambient-value"])),
    }
    const env = codexChildEnvironment("/dsh/data/chatgpt-usage/codex-home", ambient)
    expect(env.CODEX_HOME).toBe("/dsh/data/chatgpt-usage/codex-home")
    for (const name of REMOVED) {
      expect(Object.hasOwn(env, name)).toBe(true)
      expect(env[name]).toBeUndefined()
    }
    expect(Object.hasOwn(env, "UNRELATED")).toBe(false)
    expect(Object.hasOwn(env, "PATH")).toBe(false)
  })

  it("removes every inherited OpenAI and Codex variable", () => {
    const env = codexChildEnvironment("/home/codex", {
      OPENAI_FUTURE_SETTING: "1",
      CODEX_FUTURE_SETTING: "1",
      CHATGPT_FUTURE_SETTING: "1",
      AZURE_OPENAI_FUTURE_SETTING: "1",
    })
    expect(env.OPENAI_FUTURE_SETTING).toBeUndefined()
    expect(env.CODEX_FUTURE_SETTING).toBeUndefined()
    expect(env.CHATGPT_FUTURE_SETTING).toBeUndefined()
    expect(env.AZURE_OPENAI_FUTURE_SETTING).toBeUndefined()
  })

  it("adds tombstones for known overrides that were not inherited", () => {
    const env = codexChildEnvironment("/home/codex", {})
    expect(Object.hasOwn(env, "OPENAI_API_KEY")).toBe(true)
    expect(Object.hasOwn(env, "CODEX_ACCESS_TOKEN")).toBe(true)
    expect(Object.hasOwn(env, "OPENAI_BASE_URL")).toBe(true)
  })
})
