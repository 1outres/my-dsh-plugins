import { describe, expect, it, vi } from "vitest"
import { usageStatusStream } from "../../src/host/usage/stream"
import type { UsageStatus } from "../../src/shared/contract"

const STATUS: UsageStatus = {
  state: "signed-out",
  codexAccount: "signed-out",
  codexEmail: null,
  chatgptEmail: null,
  accountMismatch: false,
  pendingLogin: null,
  snapshot: null,
  stale: false,
  lastLoginError: null,
  lastReadError: null,
  notice: null,
}

function source() {
  let current: UsageStatus | null = null
  const listeners = new Set<() => void>()
  return {
    current: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    publish(next: UsageStatus) {
      current = next
      for (const listener of [...listeners]) listener()
    },
    setCurrent(next: UsageStatus | null) {
      current = next
    },
    listeners,
  }
}

describe("usageStatusStream", () => {
  it("yields an explicit empty state first when nothing is known", async () => {
    const fake = source()
    const iterator = usageStatusStream(fake)[Symbol.asyncIterator]()
    await expect(iterator.next()).resolves.toEqual({ done: false, value: { kind: "empty" } })
    const update = iterator.next()
    fake.publish(STATUS)
    await expect(update).resolves.toEqual({
      done: false,
      value: { kind: "status", status: STATUS },
    })
    await iterator.return?.()
  })

  it("yields the current status first, then each change", async () => {
    const fake = source()
    fake.setCurrent(STATUS)
    const iterator = usageStatusStream(fake)[Symbol.asyncIterator]()
    await expect(iterator.next()).resolves.toEqual({
      done: false,
      value: { kind: "status", status: STATUS },
    })
    const next = { ...STATUS, state: "ready" as const }
    const update = iterator.next()
    fake.publish(next)
    await expect(update).resolves.toEqual({
      done: false,
      value: { kind: "status", status: next },
    })
    await iterator.return?.()
  })

  it("skips a queued copy of the status it already yielded", async () => {
    const fake = source()
    fake.setCurrent(STATUS)
    const iterator = usageStatusStream(fake)[Symbol.asyncIterator]()
    await iterator.next()
    const next = { ...STATUS, state: "ready" as const }
    const update = iterator.next()
    fake.publish(STATUS)
    fake.publish(next)
    await expect(update).resolves.toEqual({
      done: false,
      value: { kind: "status", status: next },
    })
    await iterator.return?.()
  })

  it("stops following changes when the stream is closed", async () => {
    const fake = source()
    const iterator = usageStatusStream(fake)[Symbol.asyncIterator]()
    await iterator.next()
    await iterator.return?.()
    fake.publish(STATUS)
    expect(await iterator.next()).toEqual({ done: true, value: undefined })
    expect(fake.listeners.size).toBe(0)
  })

  it("ends the stream when its signal aborts", async () => {
    const controller = new AbortController()
    const iterator = usageStatusStream(source(), controller.signal)[Symbol.asyncIterator]()
    await iterator.next()
    const pending = iterator.next()
    controller.abort()
    await expect(pending).resolves.toEqual({ done: true, value: undefined })
  })

  it("notifies subscribers once per published status", async () => {
    const fake = source()
    const seen = vi.fn()
    fake.subscribe(seen)
    fake.publish(STATUS)
    expect(seen).toHaveBeenCalledTimes(1)
  })
})
