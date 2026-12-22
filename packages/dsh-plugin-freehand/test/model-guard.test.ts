import { HarnessError } from "@deepseek-ai/dsh-error"
import { describe, expect, it } from "vitest"
import { isSubagentChild } from "../src/agent/child"
import {
  createModelGuard,
  FreehandModelError,
  MODEL_NOT_ALLOWED_CODE,
} from "../src/agent/model-guard"

function agentWith(origin?: string) {
  return {
    id: "s1",
    session: { header: origin === undefined ? { id: "s1" } : { id: "s1", origin } },
  } as never
}

const CONFIG = {
  models: [{ provider: "claude-subscription", model: "claude-opus-5-5" }],
  childPreset: "standard",
}

const next = async () => ({ kind: "enter" as const, messages: [] })

describe("subagent child detection", () => {
  it("treats only the subagent origin as a child", () => {
    expect(isSubagentChild(agentWith("subagent"))).toBe(true)
    expect(isSubagentChild(agentWith())).toBe(false)
    expect(isSubagentChild(agentWith("side"))).toBe(false)
    expect(isSubagentChild(agentWith("rewind"))).toBe(false)
  })
})

describe("model guard", () => {
  it("blocks a subagent child whose model is not allowed", async () => {
    const guard = createModelGuard(CONFIG)
    let error: unknown
    try {
      await guard(
        {
          agent: agentWith("subagent"),
          modelSelection: { provider: "orcarouter", model: "deepseek/x" },
        },
        next,
      )
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(FreehandModelError)
    expect(error).toBeInstanceOf(HarnessError)
    expect((error as HarnessError).code).toBe(MODEL_NOT_ALLOWED_CODE)
    expect((error as Error).message).toBe(
      'The freehand preset runs only with claude-subscription/claude-opus-5-5. This subagent uses orcarouter/deepseek/x. Start it again with one of these models, or with the "standard" preset.',
    )
  })

  it("lets a subagent child with an allowed model pass", async () => {
    const guard = createModelGuard(CONFIG)
    const decision = await guard(
      {
        agent: agentWith("subagent"),
        modelSelection: { provider: "claude-subscription", model: "claude-opus-5-5" },
      },
      next,
    )
    expect(decision).toEqual({ kind: "enter", messages: [] })
  })

  it("never blocks a human session", async () => {
    const guard = createModelGuard(CONFIG)
    const decision = await guard(
      {
        agent: agentWith(),
        modelSelection: { provider: "orcarouter", model: "deepseek/x" },
      },
      next,
    )
    expect(decision).toEqual({ kind: "enter", messages: [] })
  })

  it("names the configured child preset in the message", async () => {
    const guard = createModelGuard({ ...CONFIG, childPreset: "fast" })
    await expect(
      guard(
        {
          agent: agentWith("subagent"),
          modelSelection: { provider: "orcarouter", model: "deepseek/x" },
        },
        next,
      ),
    ).rejects.toThrow('with the "fast" preset')
  })
})
