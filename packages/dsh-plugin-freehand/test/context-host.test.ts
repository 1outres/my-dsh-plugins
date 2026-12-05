import type { SessionEvent } from "@deepseek-ai/dsh-session"
import { describe, expect, it } from "vitest"
import { CONTEXT_SEQ_KEY } from "../src/core/context-view"
import { type ContextHostServices, wireContextView } from "../src/host/context-host"
import { contextSeqProjection } from "../src/host/context-seq"
import { type ContextReaderPorts, readContextView } from "../src/host/context-view"
import { assistant, call, system, text, tool, user } from "./nodes"
import { event, fakeSession } from "./session-support"

const header = {} as never

describe("context sequence projection", () => {
  const { apply, init } = contextSeqProjection

  it("starts before the first event", () => {
    expect(contextSeqProjection.key).toBe(CONTEXT_SEQ_KEY)
    expect(init(header, 0 as never)).toBe(-1)
  })

  it("moves to every event that changes what the model receives", () => {
    const replaced = {
      ...event(9, "user/message", {}),
      surfaceOp: { op: "replace", startSeq: 2, endSeq: 4 },
    } as unknown as SessionEvent
    expect(apply(-1, event(3, "user/message", {}))).toBe(3)
    expect(apply(3, replaced)).toBe(9)
    expect(apply(9, event(10, "request/header", {}))).toBe(10)
    expect(apply(10, event(11, "image/offload", {}))).toBe(11)
  })

  it("keeps its value for other events", () => {
    const logOnly = {
      ...event(5, "turn/start", {}),
      surfaceOp: undefined,
    } as unknown as SessionEvent
    expect(apply(4, logOnly)).toBe(4)
  })

  it("sends its value to the client but not in session summaries", () => {
    expect(contextSeqProjection.wire.view(7)).toBe(7)
    expect(contextSeqProjection.wire.viewSchema.parse(7)).toBe(7)
    expect(contextSeqProjection.wire.summary).toBe(false)
  })
})

function ports(
  session: ReturnType<typeof fakeSession>,
  prices: [number, number][],
): ContextReaderPorts {
  return {
    inspect: async (sessionId, read) => {
      expect(sessionId).toBe("s1")
      return read(session as never)
    },
    prices: () => prices.map(([seq, tokens]) => ({ seq, tokens })),
    contextWindow: () => 128000,
    transcriptPath: (sessionId) => `/home/u/.dsh/freehand/${sessionId}/transcript.json`,
  }
}

describe("context view of a session", () => {
  const nodes = [
    system(0, "prompt"),
    user(7, text("summary of the work so far")),
    assistant(8, call("c1", "ls")),
    tool(9, "c1", "a"),
  ]
  const replaced = {
    ...event(7, "user/message", nodes[1]?.message),
    surfaceOp: { op: "replace", startSeq: 1, endSeq: 6 },
  } as unknown as SessionEvent
  const session = fakeSession(nodes, [replaced])

  it("reads the surface with the token meter's node prices and marks replaced items", async () => {
    const view = await readContextView(
      ports(session, [
        [0, 40],
        [7, 30],
        [8, 20],
        [9, 10],
      ]),
      "s1",
    )
    expect(view.items.map((item) => [item.id, item.role, item.tokens, item.edited])).toEqual([
      [0, "system", 40, false],
      [7, "user", 30, true],
      [8, "assistant", 20, false],
      [9, "tool", 10, false],
    ])
    expect(view.totalTokens).toBe(100)
    expect(view.contextWindow).toBe(128000)
    expect(view.transcriptPath).toBe("/home/u/.dsh/freehand/s1/transcript.json")
  })

  it("fails when the token meter has no price for a node", async () => {
    await expect(readContextView(ports(session, [[0, 40]]), "s1")).rejects.toThrow(
      "the token meter has no price for surface node 7",
    )
  })
})

describe("context view wiring", () => {
  it("registers the projection and serves views read through the session query and the token meter", async () => {
    const registered: unknown[] = []
    const session = fakeSession([user(1, text("hi"))])
    const services: ContextHostServices = {
      sessionProjections: {
        register: async (definition) => {
          registered.push(definition)
        },
      },
      sessionQuery: {
        inspectSession: async (sessionId, read) => {
          expect(sessionId).toBe("s1")
          return read(session as never)
        },
      },
      tokenMeter: {
        measure: () => ({ nodes: [{ seq: 1, tokens: 12 }] }),
        contextPressure: () => ({ contextWindow: 64000 }),
      },
    }
    let served: ((sessionId: string) => Promise<unknown>) | undefined
    await wireContextView(services, "/home/u/.dsh/freehand", (api) => {
      served = api.view
    })
    expect(registered).toEqual([contextSeqProjection])
    expect(await served?.("s1")).toEqual({
      items: [
        {
          id: 1,
          role: "user",
          source: "user",
          toolCalls: 0,
          preview: "hi",
          images: 0,
          tokens: 12,
          edited: false,
        },
      ],
      totalTokens: 12,
      contextWindow: 64000,
      transcriptPath: "/home/u/.dsh/freehand/s1/transcript.json",
    })
  })

  it("leaves the window out when the token meter does not know it", async () => {
    const session = fakeSession([user(1, text("hi"))])
    let served: ((sessionId: string) => Promise<{ contextWindow: number | null }>) | undefined
    await wireContextView(
      {
        sessionProjections: { register: async () => {} },
        sessionQuery: { inspectSession: async (_id, read) => read(session as never) },
        tokenMeter: {
          measure: () => ({ nodes: [{ seq: 1, tokens: 1 }] }),
          contextPressure: () => ({}),
        },
      },
      "/r",
      (api) => {
        served = api.view
      },
    )
    expect((await served?.("s1"))?.contextWindow).toBeNull()
  })
})
