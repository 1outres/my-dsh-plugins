import type { RemotePromptAnswer, RemotePromptRequest } from "../shared/types"
import type { RemotePendingInteraction } from "./pending"
import { PromptStore, type PromptStoreCopy } from "./prompt-store"
import type {
  ClientContext,
  PendingInteractionPublisher,
  PromptBridge,
  PromptRemote,
  RemoteAnswerResult,
  RemoteStreamHandle,
} from "./types"

const PACKAGE = "@loutres/dsh-plugin-remote"

/** The Host method names and the wire names must stay in sync with the Host service. */
const codec = {
  mode: "strict" as const,
  typeSymbol: "@loutres/dsh-plugin-remote/json",
  create: () => ({ parse: (value: unknown) => value }),
}

const contribution = {
  package: PACKAGE,
  descriptors: [
    {
      id: `${PACKAGE}#prompts`,
      service: "remotePrompt",
      namespace: "remotePrompt",
      method: "prompts",
      mode: "stream",
      invocation: { kind: "direct" },
      parameters: [],
      cancellation: { parameter: "signal" },
      result: codec,
    },
    {
      id: `${PACKAGE}#answer`,
      service: "remotePrompt",
      namespace: "remotePrompt",
      method: "answer",
      invocation: { kind: "direct" },
      parameters: [
        { name: "requestId", wire: "requestId", source: "json", codec },
        { name: "answer", wire: "answer", source: "json", codec },
      ],
      result: codec,
    },
  ],
}

const DEFAULT_RECONNECT_DELAY_MS = 1000

export interface HostPromptBridgeOptions {
  readonly remote: PromptRemote
  readonly publish: PendingInteractionPublisher<RemotePendingInteraction>
  readonly copyOf: PromptStoreCopy
  readonly reconnectDelayMs?: number
}

export class HostPromptBridge implements PromptBridge {
  readonly #remote: PromptRemote
  readonly #store: PromptStore
  readonly #reconnectDelayMs: number
  #disposed = false
  #handle: RemoteStreamHandle | undefined

  constructor(options: HostPromptBridgeOptions) {
    this.#remote = options.remote
    this.#store = new PromptStore(options.publish, options.copyOf)
    this.#reconnectDelayMs = options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS
  }

  start(): void {
    void this.#pump()
  }

  waiting(callId: string): boolean {
    return this.#store.waiting(callId)
  }

  isOpen(promptId: string): boolean {
    return this.#store.has(promptId)
  }

  subscribe(listener: () => void): () => void {
    return this.#store.subscribe(listener)
  }

  async answer(prompt: RemotePromptRequest, answer: RemotePromptAnswer): Promise<void> {
    const result: RemoteAnswerResult = await this.#remote.answer(prompt.id, answer)
    if (!result.ok) throw new Error(result.error?.message ?? "The Host refused the answer")
    if (result.value?.accepted === false) {
      this.#store.close(prompt.id)
      throw new Error("This prompt is no longer waiting for an answer")
    }
  }

  dispose(): void {
    this.#disposed = true
    this.#handle?.dispose()
    this.#handle = undefined
    this.#store.dispose()
  }

  async #pump(): Promise<void> {
    while (!this.#disposed) {
      try {
        const handle = this.#remote.prompts()
        this.#handle = handle
        for await (const event of handle) {
          if (this.#disposed) break
          this.#store.apply(event)
        }
      } catch {
        if (this.#disposed) return
        await delay(this.#reconnectDelayMs)
      } finally {
        this.#handle = undefined
      }
    }
  }
}

/** The plugin mounts this namespace itself, so an inject would deadlock. */
function promptRemote(ctx: ClientContext): PromptRemote {
  const remote = ctx.get("remote.remotePrompt")
  if (remote === undefined) throw new Error("The remote prompt stream is not mounted")
  return remote as PromptRemote
}

export async function createPromptBridge(
  ctx: ClientContext,
  publish: PendingInteractionPublisher<RemotePendingInteraction>,
  copyOf: PromptStoreCopy,
): Promise<PromptBridge> {
  await ctx.remote.$mount(contribution)
  const bridge = new HostPromptBridge({ remote: promptRemote(ctx), publish, copyOf })
  bridge.start()
  return bridge
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
