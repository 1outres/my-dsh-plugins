import { describe, expect, it } from "vitest"
import { createStore, deriveStore } from "../src/client/store"

describe("stores", () => {
  it("keeps a value and tells listeners when it changes", () => {
    const store = createStore(1)
    const seen: number[] = []
    const stop = store.subscribe(() => seen.push(store.getSnapshot()))
    store.set(2)
    store.set(2)
    stop()
    store.set(3)
    expect(seen).toEqual([2])
    expect(store.getSnapshot()).toBe(3)
  })

  it("derives one value from several stores and keeps the same reference while it is equal", () => {
    const left = createStore({ n: 1 })
    const right = createStore("a")
    const derived = deriveStore([left, right] as const, ([l, r]) => ({ text: `${r}${l.n}` }))
    const first = derived.getSnapshot()
    expect(first).toEqual({ text: "a1" })
    left.set({ n: 1 })
    expect(derived.getSnapshot()).toBe(first)
    let calls = 0
    const stop = derived.subscribe(() => {
      calls += 1
    })
    right.set("b")
    expect(derived.getSnapshot()).toEqual({ text: "b1" })
    stop()
    left.set({ n: 2 })
    expect(calls).toBe(1)
  })
})
