import { describe, expect, it } from "vitest"
import { answerPrompt } from "../src/host/prompts/answer"
import { PromptBroker } from "../src/host/prompts/broker"
import { promptEvents } from "../src/host/prompts/stream"
import type { RemotePromptRequest } from "../src/shared/types"

const request: Omit<RemotePromptRequest, "id"> = {
  sessionId: "s",
  callId: "c",
  kind: "secret",
  title: "",
  fields: [{ name: "login", label: "Login password", masked: true }],
}

async function nextOf<T>(iterator: AsyncIterator<T>): Promise<T> {
  const next = await iterator.next()
  if (next.done === true) throw new Error("The stream ended")
  return next.value
}

describe("promptEvents", () => {
  it("starts with a snapshot of every open prompt", async () => {
    const broker = new PromptBroker()
    const first = broker.ask({ ...request, callId: "c1" })
    const second = broker.ask({ ...request, callId: "c2" })
    const iterator = promptEvents(broker)[Symbol.asyncIterator]()
    const snapshot = await nextOf(iterator)
    expect(snapshot).toEqual({ type: "snapshot", prompts: broker.pending() })
    expect(snapshot.type === "snapshot" ? snapshot.prompts : []).toHaveLength(2)
    for (const prompt of [...broker.pending()]) {
      broker.answer(prompt.id, { decision: "reject" })
    }
    await Promise.all([first, second])
    await iterator.return?.()
  })

  it("sends a snapshot even when no prompt is open", async () => {
    const broker = new PromptBroker()
    const iterator = promptEvents(broker)[Symbol.asyncIterator]()
    await expect(nextOf(iterator)).resolves.toEqual({ type: "snapshot", prompts: [] })
    await iterator.return?.()
  })

  it("sends prompts and closes that happen after the snapshot", async () => {
    const broker = new PromptBroker()
    const iterator = promptEvents(broker)[Symbol.asyncIterator]()
    await nextOf(iterator)
    const answer = broker.ask({ ...request, callId: "c1" })
    const opened = await nextOf(iterator)
    expect(opened.type).toBe("prompt")
    const prompt = broker.pending()[0] as RemotePromptRequest
    broker.answer(prompt.id, { decision: "reject" })
    await expect(nextOf(iterator)).resolves.toEqual({ type: "close", id: prompt.id })
    await answer
    await iterator.return?.()
  })
})

describe("answerPrompt", () => {
  it("reports a closed prompt without failing the call", async () => {
    const broker = new PromptBroker()
    expect(answerPrompt(broker, "gone", { decision: "reject" })).toEqual({
      accepted: false,
    })
  })

  it("accepts the answer of an open prompt", async () => {
    const broker = new PromptBroker()
    const answer = broker.ask({ ...request, callId: "c1" })
    const prompt = broker.pending()[0] as RemotePromptRequest
    expect(answerPrompt(broker, prompt.id, { decision: "reject" })).toEqual({
      accepted: true,
    })
    await expect(answer).resolves.toEqual({ decision: "reject" })
  })
})
