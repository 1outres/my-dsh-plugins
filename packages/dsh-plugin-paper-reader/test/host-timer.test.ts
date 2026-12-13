import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { expire, newTimer, TimerScheduler, timerTransition } from "../src/host/timer"
import { FakeClock, makeRecord, openStore, tempDir } from "./host-support"

const MIN = 60_000

describe("timerTransition", () => {
  it("starts, pauses, resumes with Host timestamps", () => {
    let timer = newTimer(60, 0)
    expect(timer).toMatchObject({
      status: "idle",
      durationMs: 60 * MIN,
      remainingMs: 60 * MIN,
      endsAt: null,
    })
    timer = timerTransition(timer, { kind: "start" }, 1_000)
    expect(timer).toMatchObject({ status: "running", endsAt: 1_000 + 60 * MIN })
    expect(timerTransition(timer, { kind: "start" }, 5_000)).toBe(timer)
    timer = timerTransition(timer, { kind: "pause" }, 1_000 + 10 * MIN)
    expect(timer).toMatchObject({ status: "paused", remainingMs: 50 * MIN, endsAt: null })
    expect(timerTransition(timer, { kind: "pause" }, 0)).toBe(timer)
  })

  it("extends running, paused, and expired timers", () => {
    const running = timerTransition(newTimer(60, 0), { kind: "start" }, 0)
    expect(timerTransition(running, { kind: "extend", minutes: 10 }, 5)).toMatchObject({
      endsAt: 70 * MIN,
      durationMs: 70 * MIN,
    })
    const expired = expire(running, 60 * MIN)
    const extended = timerTransition(expired, { kind: "extend", minutes: 10 }, 61 * MIN)
    expect(extended).toMatchObject({ status: "paused", remainingMs: 10 * MIN, expiredAt: null })
    expect(() => timerTransition(running, { kind: "extend", minutes: 121 }, 0)).toThrow()
    expect(() => timerTransition(running, { kind: "extend", minutes: 0 }, 0)).toThrow()
  })

  it("setDuration preserves elapsed time and reset keeps memoPromptSeq", () => {
    const running = timerTransition(newTimer(60, 0), { kind: "start" }, 0)
    const shorter = timerTransition(running, { kind: "setDuration", minutes: 30 }, 20 * MIN)
    expect(shorter).toMatchObject({
      status: "running",
      durationMs: 30 * MIN,
      remainingMs: 10 * MIN,
      endsAt: 30 * MIN,
    })
    const zero = timerTransition(running, { kind: "setDuration", minutes: 10 }, 20 * MIN)
    expect(zero).toMatchObject({ status: "expired", memoPromptSeq: 1 })
    const reset = timerTransition(zero, { kind: "reset" }, 21 * MIN)
    expect(reset).toMatchObject({
      status: "idle",
      remainingMs: 10 * MIN,
      memoPromptSeq: 1,
      expiredAt: null,
    })
  })
})

describe("TimerScheduler", () => {
  let dir: Awaited<ReturnType<typeof tempDir>>
  beforeEach(async () => {
    dir = await tempDir()
    vi.useFakeTimers()
  })
  afterEach(async () => {
    vi.useRealTimers()
    await dir.cleanup()
  })

  it("expires exactly once at the Host deadline and increments memoPromptSeq", async () => {
    const clock = new FakeClock(0)
    const store = await openStore(dir.path, clock)
    const record = makeRecord({ now: 0 })
    await store.create(record)
    const expired: [string, number][] = []
    const scheduler = new TimerScheduler(store, clock, {
      expired: (id, seq) => expired.push([id, seq]),
    })
    const frame = await scheduler.update(record.summary.id, { kind: "start" })
    expect(frame.value.endsAt).toBe(60 * MIN)
    clock.advance(60 * MIN)
    await vi.advanceTimersByTimeAsync(60 * MIN)
    await vi.waitFor(() => expect(store.get(record.summary.id)?.timer.status).toBe("expired"))
    expect(store.get(record.summary.id)?.timer.memoPromptSeq).toBe(1)
    await scheduler.update(record.summary.id, { kind: "pause" })
    expect(expired).toEqual([[record.summary.id, 1]])
    scheduler.dispose()
  })

  it("does not pause when the wake-up fires before the deadline", async () => {
    const clock = new FakeClock(0)
    const store = await openStore(dir.path, clock)
    const record = makeRecord({ now: 0 })
    await store.create(record)
    const scheduler = new TimerScheduler(store, clock, { expired: () => {} })
    await scheduler.update(record.summary.id, { kind: "start" })
    clock.advance(60 * MIN - 5)
    await vi.advanceTimersByTimeAsync(60 * MIN)
    expect(store.get(record.summary.id)?.timer.status).toBe("running")
    clock.advance(5)
    await vi.advanceTimersByTimeAsync(10)
    await vi.waitFor(() => expect(store.get(record.summary.id)?.timer.status).toBe("expired"))
    scheduler.dispose()
  })

  it("expires overdue running timers on activation", async () => {
    const clock = new FakeClock(0)
    const store = await openStore(dir.path, clock)
    const record = makeRecord({ now: 0 })
    await store.create({ ...record, timer: timerTransition(record.timer, { kind: "start" }, 0) })
    clock.advance(2 * 60 * MIN)
    const restarted = await openStore(dir.path, clock)
    const expired: number[] = []
    const scheduler = new TimerScheduler(restarted, clock, {
      expired: (_id, seq) => expired.push(seq),
    })
    await scheduler.resume()
    expect(restarted.get(record.summary.id)?.timer).toMatchObject({
      status: "expired",
      remainingMs: 0,
      memoPromptSeq: 1,
    })
    expect(expired).toEqual([1])
    scheduler.dispose()
  })
})
