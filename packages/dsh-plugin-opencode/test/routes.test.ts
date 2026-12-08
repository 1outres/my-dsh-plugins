import { describe, expect, it, vi } from "vitest"
import type { OpencodeLogin } from "../src/auth"
import { type LiveModel, mergeModels, modelFromLive } from "../src/catalog"
import { createRoutes } from "../src/routes"

const login: OpencodeLogin = { token: "st_token", expires: undefined, orgId: "org_1" }
const reader = { get: async () => login, peek: () => login }

const liveChat = (id: string, overrides: Partial<LiveModel> = {}): LiveModel => ({
  id,
  name: id.toUpperCase(),
  type: "chat",
  modalities: { input: ["text", "image/png"] },
  capabilities: {
    tools: { supported: true },
    reasoning: { supported: true, effort: ["low", "high"] },
  },
  limit: { context: 200_000, output: 64_000 },
  recommended_api: "chat-completions",
  api: { "chat-completions": { base_url: "https://opencode.ai/inference/go/openai/v1" } },
  ...overrides,
})

describe("modelFromLive", () => {
  it("converts a tool-using chat model on a protocol pi-ai implements", () => {
    const model = modelFromLive("opencode-go", liveChat("new-model")) as unknown as Record<
      string,
      unknown
    >
    expect(model).toMatchObject({
      id: "new-model",
      name: "NEW-MODEL",
      provider: "opencode-go",
      api: "openai-completions",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      input: ["text", "image"],
      contextWindow: 200_000,
      maxTokens: 64_000,
      reasoning: true,
    })
    expect(model.thinkingLevelMap).toMatchObject({ off: null, low: "low", medium: null })
  })

  it("strips /v1 from an Anthropic endpoint, which pi-ai appends itself", () => {
    const model = modelFromLive(
      "opencode-go",
      liveChat("claude-x", {
        recommended_api: "messages",
        api: { messages: { base_url: "https://opencode.ai/inference/go/anthropic/v1" } },
      }),
    )
    expect(model).toMatchObject({
      api: "anthropic-messages",
      baseUrl: "https://opencode.ai/inference/go/anthropic",
    })
  })

  it("falls back to a supported protocol when the recommended one is not", () => {
    const model = modelFromLive(
      "opencode-go",
      liveChat("gemini-x", {
        recommended_api: "interactions",
        api: {
          interactions: { base_url: "https://x/google/v1beta" },
          "generate-content": { base_url: "https://x/google/v1beta" },
        },
      }),
    )
    expect(model).toMatchObject({ api: "google-generative-ai" })
  })

  it("skips models an agent cannot use", () => {
    const embedding = liveChat("embed", { type: "embedding" })
    const noTools = liveChat("plain", { capabilities: { tools: { supported: false } } })
    const unknownApi = liveChat("decide", {
      recommended_api: "systemone",
      api: { systemone: { base_url: "https://x" } },
    })
    for (const entry of [embedding, noTools, unknownApi]) {
      expect(modelFromLive("opencode-go", entry)).toBeUndefined()
    }
  })
})

describe("mergeModels", () => {
  const catalogModel = (id: string) =>
    ({ id, name: `catalog ${id}`, api: "openai-completions" }) as never

  it("follows the live list, preferring the installed catalog entry", () => {
    const merged = mergeModels(
      "opencode-go",
      [catalogModel("kept"), catalogModel("retired")],
      [liveChat("new"), liveChat("kept")],
    )
    expect(merged.map((model) => [model.id, model.name])).toEqual([
      ["new", "NEW"],
      ["kept", "catalog kept"],
    ])
  })

  it("serves the installed catalog until a live list arrives", () => {
    expect(mergeModels("opencode-go", [catalogModel("a")], undefined).map((m) => m.id)).toEqual([
      "a",
    ])
  })
})

describe("createRoutes", () => {
  it("registers only the enabled routes, each backed by pi-ai's catalog", () => {
    const routes = createRoutes({ go: true, zen: false }, reader, vi.fn())
    expect(routes.ids).toEqual(["opencode-go"])
    const profile = routes.profiles().get("opencode-go")
    expect(profile?.displayName).toBe("OpenCode Go")
    expect(profile?.piProvider?.getModels().length).toBeGreaterThan(0)
  })

  it("swaps in the live model list and keeps the profiles when it did not change", async () => {
    const fetcher = vi.fn(async () => ({ data: [liveChat("only-live")] }))
    const routes = createRoutes({ go: true, zen: true }, reader, fetcher)
    await routes.refresh()
    const first = routes.profiles()
    expect(
      first
        .get("opencode")
        ?.piProvider?.getModels()
        .map((m) => m.id),
    ).toEqual(["only-live"])
    expect(fetcher).toHaveBeenCalledWith(expect.stringContaining("/inference/go/"), login)
    await routes.refresh()
    expect(routes.profiles()).toBe(first)
  })

  it("keeps the previous list of a route whose refresh fails", async () => {
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes("/go/")) throw new Error("offline")
      return { data: [liveChat("zen-model")] }
    })
    const routes = createRoutes({ go: true, zen: true }, reader, fetcher)
    const goBefore = routes.profiles().get("opencode-go")?.piProvider?.getModels()
    await expect(routes.refresh()).rejects.toThrow(/OpenCode Go: offline/)
    expect(routes.profiles().get("opencode-go")?.piProvider?.getModels()).toEqual(goBefore)
    expect(
      routes
        .profiles()
        .get("opencode")
        ?.piProvider?.getModels()
        .map((m) => m.id),
    ).toEqual(["zen-model"])
  })

  it("adds the organization and session headers opencode routes on", () => {
    const routes = createRoutes({ go: true, zen: false }, reader, vi.fn())
    const headers = routes.headers(
      {
        provider: "opencode-go",
        model: "glm-5.3",
        sessionId: "session-1",
        baseURL: "https://opencode.ai/inference/go/openai/v1",
      } as never,
      new Headers(),
    )
    expect(headers.get("x-opencode-org-id")).toBe("org_1")
    expect(headers.get("x-opencode-session")).toBe("session-1")
  })
})
