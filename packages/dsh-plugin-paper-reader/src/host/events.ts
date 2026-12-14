export class EventBus<Events extends Record<string, unknown>> {
  readonly #listeners = new Map<keyof Events, Set<(value: never) => void>>()

  on<Key extends keyof Events>(key: Key, listener: (value: Events[Key]) => void): () => void {
    const listeners = this.#listeners.get(key) ?? new Set()
    listeners.add(listener as (value: never) => void)
    this.#listeners.set(key, listeners)
    return () => {
      listeners.delete(listener as (value: never) => void)
      if (listeners.size === 0) this.#listeners.delete(key)
    }
  }

  emit<Key extends keyof Events>(key: Key, value: Events[Key]): void {
    for (const listener of [...(this.#listeners.get(key) ?? [])]) {
      try {
        ;(listener as (value: Events[Key]) => void)(value)
      } catch {
        // A subscriber must never roll back an already committed write.
      }
    }
  }
}
