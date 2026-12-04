import type { PreStepDecision } from "@deepseek-ai/dsh-agent"
import type { UserMessage } from "@deepseek-ai/dsh-llm"
import { describe, expect, it } from "vitest"
import { createStepFilter } from "../src/agent/steps"

function message(kind: string, value = kind): UserMessage {
  return {
    id: value,
    role: "user",
    content: [{ type: "text", text: value }],
    source: { kind },
  } as unknown as UserMessage
}

const CONTEXT = message("freehand-context", "context block")

function setup(surface: number[]) {
  const asked: unknown[] = []
  const filter = createStepFilter({
    droppedSources: new Set(["repeat-tool-reminder"]),
    contextMessage: async (agent, signal) => {
      asked.push([agent, signal])
      return CONTEXT
    },
  })
  const agent = { session: { surface: { nodes: surface } } }
  const signal = new AbortController().signal
  const payload = { agent, signal } as never
  return { filter, asked, payload, agent, signal }
}

describe("step filter", () => {
  it("drops the configured reminders from the decision of the inner listeners", async () => {
    const { filter, payload } = setup([0, 1])
    const decision = await filter(
      payload,
      async (): Promise<PreStepDecision> => ({
        kind: "enter",
        messages: [message("user"), message("repeat-tool-reminder"), message("goal")],
      }),
    )
    expect(decision).toEqual({ kind: "enter", messages: [message("user"), message("goal")] })
  })

  it("keeps the other fields of the decision", async () => {
    const { filter, payload } = setup([0])
    const decision = await filter(
      payload,
      async (): Promise<PreStepDecision> => ({
        kind: "enter",
        messages: [],
        startsRequestSeries: true,
      }),
    )
    expect(decision).toEqual({ kind: "enter", messages: [], startsRequestSeries: true })
  })

  it("passes a rejection through", async () => {
    const { filter, payload, asked } = setup([])
    expect(await filter(payload, async () => ({ kind: "reject" }))).toEqual({ kind: "reject" })
    expect(asked).toEqual([])
  })

  it("puts the context block before the first step's messages of an empty session", async () => {
    const { filter, payload, asked, agent, signal } = setup([])
    const decision = await filter(
      payload,
      async (): Promise<PreStepDecision> => ({
        kind: "enter",
        messages: [message("user", "task")],
      }),
    )
    expect(decision).toEqual({ kind: "enter", messages: [CONTEXT, message("user", "task")] })
    expect(asked).toEqual([[agent, signal]])
  })
})
