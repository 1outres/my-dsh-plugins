import type { RemotePromptEvent, RemotePromptRequest } from "../shared/types"
import { type PendingCopy, RemotePendingInteraction } from "./pending"
import type { PendingInteractionPublisher } from "./types"

export type PromptStoreCopy = (prompt: RemotePromptRequest) => PendingCopy

interface Entry {
  readonly prompt: RemotePromptRequest
  readonly pending: RemotePendingInteraction
  readonly withdraw: () => void
}

const release = (): Promise<void> => Promise.resolve()

export class PromptStore {
  readonly #entries = new Map<string, Entry>()
  readonly #listeners = new Set<() => void>()
  readonly #publish: PendingInteractionPublisher<RemotePendingInteraction>
  readonly #copyOf: PromptStoreCopy

  constructor(
    publish: PendingInteractionPublisher<RemotePendingInteraction>,
    copyOf: PromptStoreCopy,
  ) {
    this.#publish = publish
    this.#copyOf = copyOf
  }

  apply(event: RemotePromptEvent): void {
    let changed = false
    if (event.type === "snapshot") {
      const open = new Set(event.prompts.map((prompt) => prompt.id))
      for (const id of [...this.#entries.keys()]) {
        if (!open.has(id)) changed = this.#remove(id) || changed
      }
      for (const prompt of event.prompts) changed = this.#open(prompt) || changed
    } else if (event.type === "prompt") {
      changed = this.#open(event.prompt)
    } else {
      changed = this.#remove(event.id)
    }
    if (changed) this.#notify()
  }

  waiting(callId: string): boolean {
    for (const entry of this.#entries.values()) {
      if (entry.prompt.callId === callId) return true
    }
    return false
  }

  has(id: string): boolean {
    return this.#entries.has(id)
  }

  close(id: string): void {
    if (this.#remove(id)) this.#notify()
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  dispose(): void {
    for (const id of [...this.#entries.keys()]) this.#remove(id)
    this.#listeners.clear()
  }

  #open(prompt: RemotePromptRequest): boolean {
    if (this.#entries.has(prompt.id)) return false
    const pending = new RemotePendingInteraction(prompt, this.#copyOf(prompt))
    const withdraw = this.#publish(pending, release)
    this.#entries.set(prompt.id, { prompt, pending, withdraw })
    return true
  }

  #remove(id: string): boolean {
    const entry = this.#entries.get(id)
    if (entry === undefined) return false
    this.#entries.delete(id)
    entry.withdraw()
    return true
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) listener()
  }
}
