import { describe, expect, it } from "vitest"
import { HostPromptBridge } from "../src/client/bridge"
import { pendingCopyOf, RemotePendingInteraction, selectRemotePending } from "../src/client/pending"
import type { PendingInteractionPublisher, RemoteAnswerResult } from "../src/client/types"
import type {
  RemotePromptAnswer,
  RemotePromptEvent,
  RemotePromptRequest,
  SshTarget,
} from "../src/shared/types"

const target: SshTarget = {
  name: "web1",
  transport: "ssh",
  kind: "linux",
  host: "web1.lab",
  sshOptions: [],
  secrets: ["login"],
  initCommands: [],
}

function prompt(
  id: string,
  kind: RemotePromptRequest["kind"] = "register",
  sessionId = "session-1",
  callId = `call-${id}`,
): RemotePromptRequest {
  return {
    id,
    sessionId,
    callId,
    kind,
    title: "",
    target,
    fields: [{ name: "login", label: "Login password", masked: true }],
  }
}

class RecordingPublisher {
  readonly live = new Map<
    string,
    { interaction: RemotePendingInteraction; delegate: () => Promise<void> }
  >()
  readonly removals: string[] = []
  readonly publish: PendingInteractionPublisher<RemotePendingInteraction> = (
    interaction,
    delegate,
  ) => {
    if (this.live.has(interaction.key)) throw new Error("duplicate key")
    this.live.set(interaction.key, { interaction, delegate })
    return () => {
      if (!this.live.delete(interaction.key)) return
      this.removals.push(interaction.key)
    }
  }
}

class FakeStream implements AsyncIterable<RemotePromptEvent> {
  readonly #queue: RemotePromptEvent[] = []
  readonly #waiters: Array<() => void> = []
  #closed = false

  push(event: RemotePromptEvent): void {
    this.#queue.push(event)
    for (const wake of this.#waiters.splice(0)) wake()
  }

  end(): void {
    this.#closed = true
    for (const wake of this.#waiters.splice(0)) wake()
  }

  dispose(): void {
    this.end()
  }

  async *[Symbol.asyncIterator](): AsyncIterator<RemotePromptEvent> {
    while (!this.#closed) {
      const next = this.#queue.shift()
      if (next !== undefined) {
        yield next
        continue
      }
      await new Promise<void>((resolve) => this.#waiters.push(resolve))
    }
  }
}

class FakeRemote {
  readonly streams: FakeStream[] = []
  readonly answers: Array<{ id: string; answer: RemotePromptAnswer }> = []
  result: RemoteAnswerResult = { ok: true, value: { accepted: true } }

  prompts(): FakeStream {
    const stream = new FakeStream()
    this.streams.push(stream)
    return stream
  }

  async answer(id: string, answer: RemotePromptAnswer) {
    this.answers.push({ id, answer })
    return await this.result
  }
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  throw new Error("The condition did not become true")
}

function bridgeWith(): {
  bridge: HostPromptBridge
  remote: FakeRemote
  publisher: RecordingPublisher
} {
  const remote = new FakeRemote()
  const publisher = new RecordingPublisher()
  const bridge = new HostPromptBridge({
    remote,
    publish: publisher.publish,
    copyOf: (request) => pendingCopyOf(request, `Card: ${request.kind}`),
    reconnectDelayMs: 1,
  })
  bridge.start()
  return { bridge, remote, publisher }
}

describe("remote pending interactions", () => {
  it("publishes one interaction for an open prompt and withdraws it when it closes", async () => {
    const { bridge, remote, publisher } = bridgeWith()
    await waitFor(() => remote.streams.length === 1)
    const stream = remote.streams[0] as FakeStream
    stream.push({ type: "snapshot", prompts: [prompt("p1")] })
    await waitFor(() => publisher.live.size === 1)
    const published = publisher.live.get("remote:p1")
    expect(published?.interaction).toBeInstanceOf(RemotePendingInteraction)
    expect(published?.interaction.kind).toBe("approval")
    expect(published?.interaction.sessionId).toBe("session-1")
    expect(published?.interaction.toolName).toBe("Card: register")
    expect(published?.interaction.reason).toBe("web1")
    expect(bridge.waiting("call-p1")).toBe(true)
    stream.push({ type: "close", id: "p1" })
    await waitFor(() => publisher.live.size === 0)
    expect(publisher.removals).toEqual(["remote:p1"])
    expect(bridge.waiting("call-p1")).toBe(false)
    bridge.dispose()
  })

  it("uses question and a non-secret question text for a password prompt", async () => {
    const { bridge, remote, publisher } = bridgeWith()
    await waitFor(() => remote.streams.length === 1)
    const stream = remote.streams[0] as FakeStream
    stream.push({ type: "snapshot", prompts: [prompt("p1", "secret")] })
    await waitFor(() => publisher.live.size === 1)
    const published = publisher.live.get("remote:p1")?.interaction
    expect(published?.kind).toBe("question")
    expect(published?.questions?.[0]?.question).toBe("Card: secret: web1")
    expect(published?.toolName).toBeUndefined()
    bridge.dispose()
  })

  it("keeps the same interaction when a reconnect replays the same prompt", async () => {
    const { bridge, remote, publisher } = bridgeWith()
    await waitFor(() => remote.streams.length === 1)
    const firstStream = remote.streams[0] as FakeStream
    firstStream.push({ type: "snapshot", prompts: [prompt("p1")] })
    await waitFor(() => publisher.live.size === 1)
    const first = publisher.live.get("remote:p1")?.interaction
    firstStream.end()
    await waitFor(() => remote.streams.length === 2)
    const secondStream = remote.streams[1] as FakeStream
    secondStream.push({ type: "snapshot", prompts: [prompt("p1")] })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(publisher.removals).toEqual([])
    expect(publisher.live.get("remote:p1")?.interaction).toBe(first)
    bridge.dispose()
  })

  it("withdraws a prompt that is gone on reconnect and keeps the others", async () => {
    const { bridge, remote, publisher } = bridgeWith()
    await waitFor(() => remote.streams.length === 1)
    const firstStream = remote.streams[0] as FakeStream
    firstStream.push({ type: "snapshot", prompts: [prompt("p1"), prompt("p2")] })
    await waitFor(() => publisher.live.size === 2)
    const kept = publisher.live.get("remote:p2")?.interaction
    firstStream.end()
    await waitFor(() => remote.streams.length === 2)
    const secondStream = remote.streams[1] as FakeStream
    secondStream.push({ type: "snapshot", prompts: [prompt("p2")] })
    await waitFor(() => publisher.live.size === 1)
    expect(publisher.live.has("remote:p1")).toBe(false)
    expect(publisher.live.get("remote:p2")?.interaction).toBe(kept)
    bridge.dispose()
  })

  it("publishes every prompt of one session and prompts of sessions that are not open", async () => {
    const { bridge, remote, publisher } = bridgeWith()
    await waitFor(() => remote.streams.length === 1)
    const stream = remote.streams[0] as FakeStream
    stream.push({
      type: "snapshot",
      prompts: [
        prompt("p1", "register", "session-1"),
        prompt("p2", "hostkey", "session-1"),
        prompt("p3", "secret", "session-2"),
      ],
    })
    await waitFor(() => publisher.live.size === 3)
    expect([...publisher.live.keys()].sort()).toEqual(["remote:p1", "remote:p2", "remote:p3"])
    expect(publisher.live.get("remote:p3")?.interaction.sessionId).toBe("session-2")
    bridge.dispose()
  })

  it("withdraws everything when it is disposed", async () => {
    const { bridge, remote, publisher } = bridgeWith()
    await waitFor(() => remote.streams.length === 1)
    const stream = remote.streams[0] as FakeStream
    stream.push({ type: "snapshot", prompts: [prompt("p1"), prompt("p2")] })
    await waitFor(() => publisher.live.size === 2)
    bridge.dispose()
    expect(publisher.live.size).toBe(0)
    expect(publisher.removals).toHaveLength(2)
  })

  it("does not hand the prompt back when its delegate runs", async () => {
    const { bridge, remote, publisher } = bridgeWith()
    await waitFor(() => remote.streams.length === 1)
    const stream = remote.streams[0] as FakeStream
    stream.push({ type: "snapshot", prompts: [prompt("p1")] })
    await waitFor(() => publisher.live.size === 1)
    const live = publisher.live.get("remote:p1")
    const delegate = live?.delegate
    if (delegate === undefined) throw new Error("The delegate is missing")
    await expect(delegate()).resolves.toBeUndefined()
    expect(publisher.live.has("remote:p1")).toBe(true)
    expect(remote.answers).toEqual([])
    bridge.dispose()
  })

  it("removes a prompt when the Host says its answer came too late", async () => {
    const { bridge, remote, publisher } = bridgeWith()
    await waitFor(() => remote.streams.length === 1)
    const stream = remote.streams[0] as FakeStream
    stream.push({ type: "snapshot", prompts: [prompt("p1")] })
    await waitFor(() => publisher.live.size === 1)
    remote.result = { ok: true, value: { accepted: false } }
    const pending = publisher.live.get("remote:p1")?.interaction
    if (pending === undefined) throw new Error("The interaction is missing")
    await expect(bridge.answer(pending.prompt, { decision: "reject" })).rejects.toThrow(
      "This prompt is no longer waiting for an answer",
    )
    expect(publisher.live.size).toBe(0)
    bridge.dispose()
  })

  it("keeps a prompt when an answer fails so the card can try again", async () => {
    const { bridge, remote, publisher } = bridgeWith()
    await waitFor(() => remote.streams.length === 1)
    const stream = remote.streams[0] as FakeStream
    stream.push({ type: "snapshot", prompts: [prompt("p1")] })
    await waitFor(() => publisher.live.size === 1)
    remote.result = { ok: false, error: { message: "The Host failed" } }
    const pending = publisher.live.get("remote:p1")?.interaction
    if (pending === undefined) throw new Error("The interaction is missing")
    await expect(bridge.answer(pending.prompt, { decision: "reject" })).rejects.toThrow(
      "The Host failed",
    )
    expect(publisher.live.size).toBe(1)
    bridge.dispose()
  })
})

describe("selectRemotePending", () => {
  it("takes only its own instances", () => {
    const ours = new RemotePendingInteraction(prompt("p1"), pendingCopyOf(prompt("p1"), "title"))
    expect(selectRemotePending(ours)).toBe(ours)
    expect(selectRemotePending(undefined)).toBeNull()
  })

  it("ignores a DSH-like object with the same kind", () => {
    const dshLike = { key: "approval:1", kind: "approval", sessionId: "session-1" }
    expect(selectRemotePending(dshLike)).toBeNull()
  })
})
