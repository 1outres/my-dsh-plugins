import { describe, expect, it, vi } from "vitest"
import {
  type ConsultQuote,
  type ConsultServices,
  consultPrompt,
  openConsultation,
  sendConsultation,
} from "../src/client/consult"
import type { ConsultTarget } from "../src/shared/consult"

const quote: ConsultQuote = {
  kind: "selection",
  text: "self-attention",
  translation: "自己注意を用いる。",
  sentence: "We use self-attention.",
  sectionId: "sec-2",
  sectionLabel: "手法（原文: 3. Model）",
}

function target(sessionId: string | null): ConsultTarget {
  return {
    paperId: "p1",
    sessionId,
    cwd: "/home/me/papers",
    preset: "freehand",
    provider: "claude-subscription",
    model: "claude-opus-5-5[1m]",
    reasoningEffort: "high",
  }
}

function services(presets: Record<string, string>) {
  const prompts: { id: string; text: string }[] = []
  const created: { cwd?: string; agentPreset?: string }[] = []
  const selected: unknown[] = []
  const opened: string[] = []
  const value: ConsultServices = {
    sessions: {
      list: {
        getSnapshot: () => ({
          byId: Object.fromEntries(
            Object.entries(presets).map(([id, agentPreset]) => [
              id,
              { projectionValues: { agentPreset } },
            ]),
          ),
        }),
      },
      create: async (options) => {
        created.push(options)
        return "new-session"
      },
      retain: (id) => ({
        ready: Promise.resolve({
          session: {
            prompt: async (content: { type: "text"; text: string }[]) => {
              prompts.push({ id, text: content[0]?.text ?? "" })
              return { ok: true }
            },
          },
        }),
        release: vi.fn(),
      }),
    },
    selectModel: async (request) => {
      selected.push(request)
      return { ok: true }
    },
    openSession: (id) => opened.push(id),
  }
  return { value, prompts, created, selected, opened }
}

function bridge(sessionId: string | null) {
  const saved: string[] = []
  return {
    saved,
    consultTarget: async () => ({ status: "ok" as const, value: target(sessionId) }),
    setConsultSession: async (_paperId: string, id: string) => {
      saved.push(id)
      return { status: "ok" as const, value: target(id) }
    },
  }
}

const input = { paperId: "p1", title: "Attention", quote, question: "これは何？" }

describe("consultPrompt", () => {
  it("quotes the passage verbatim with the paper and section ids", () => {
    const text = consultPrompt(input)
    expect(text).toContain("論文: Attention (paper id: p1)")
    expect(text).toContain("> self-attention")
    expect(text).toContain("> We use self-attention.")
    expect(text).toContain("> 自己注意を用いる。")
    expect(text).toContain("質問: これは何？")
    expect(text).toContain("read_section（paperId: p1, section: sec-2）")
  })

  it("asks for an explanation when the question is empty", () => {
    expect(consultPrompt({ ...input, question: " " })).toContain(
      "質問: これについて説明してください。",
    )
  })
})

describe("sendConsultation", () => {
  it("uses the paper's Session when it runs the consultation preset", async () => {
    const s = services({ origin: "freehand" })
    const b = bridge("origin")
    expect(await sendConsultation(b, s.value, input)).toEqual({
      sessionId: "origin",
      created: false,
    })
    expect(s.created).toEqual([])
    expect(s.prompts.map((p) => p.id)).toEqual(["origin"])
    expect(s.opened).toEqual(["origin"])
  })

  it("creates a Freehand Session with the model when the paper's Session runs another preset", async () => {
    const s = services({ origin: "standard" })
    const b = bridge("origin")
    expect(await sendConsultation(b, s.value, input)).toEqual({
      sessionId: "new-session",
      created: true,
    })
    expect(s.created).toEqual([{ cwd: "/home/me/papers", agentPreset: "freehand" }])
    expect(s.selected).toEqual([
      {
        sessionId: "new-session",
        provider: "claude-subscription",
        model: "claude-opus-5-5[1m]",
        reasoningEffort: "high",
      },
    ])
    expect(b.saved).toEqual(["new-session"])
    expect(s.prompts.map((p) => p.id)).toEqual(["new-session"])
  })

  it("creates a Session when the paper has none", async () => {
    const s = services({})
    expect((await sendConsultation(bridge(null), s.value, input)).created).toBe(true)
  })

  it("does not send when the model cannot be selected", async () => {
    const s = services({})
    s.value = {
      ...s.value,
      selectModel: async () => ({ ok: false, error: { message: "unknown model" } }),
    }
    await expect(sendConsultation(bridge(null), s.value, input)).rejects.toThrow("unknown model")
    expect(s.prompts).toEqual([])
  })

  it("opens the consultation Session without writing to it", async () => {
    const s = services({ origin: "freehand" })
    expect(await openConsultation(bridge("origin"), s.value, "p1")).toEqual({
      sessionId: "origin",
      created: false,
    })
    expect(s.prompts).toEqual([])
    expect(s.opened).toEqual(["origin"])
  })

  it("puts the message in the composer draft instead of sending it", async () => {
    const s = services({ origin: "freehand" })
    const drafts: string[] = []
    s.value = {
      ...s.value,
      prepareDraft: (_binding, text) => {
        drafts.push(text)
        return true
      },
    }
    await sendConsultation(bridge("origin"), s.value, input, "draft")
    expect(s.prompts).toEqual([])
    expect(drafts[0]).toContain("質問: これは何？")
    expect(s.opened).toEqual(["origin"])
  })

  it("reports a draft the composer refuses", async () => {
    const s = services({ origin: "freehand" })
    s.value = { ...s.value, prepareDraft: () => false }
    await expect(sendConsultation(bridge("origin"), s.value, input, "draft")).rejects.toThrow(
      "input box",
    )
    expect(s.opened).toEqual([])
  })
})
