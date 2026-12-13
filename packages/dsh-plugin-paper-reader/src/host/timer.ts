import type { PaperTimer, TimerAction, TimerWatchFrame } from "../shared/model"
import type { Clock, PaperStore } from "./contract"
import { fail } from "./errors"

export function newTimer(minutes: number, now: number): PaperTimer {
  const durationMs = minutes * 60_000
  return {
    status: "idle",
    durationMs,
    remainingMs: durationMs,
    endsAt: null,
    updatedAt: now,
    expiredAt: null,
    memoPromptSeq: 0,
  }
}

export function timerTransition(timer: PaperTimer, action: TimerAction, now: number): PaperTimer {
  const updated = { ...timer, updatedAt: now }
  switch (action.kind) {
    case "start":
      if (timer.status !== "idle" && timer.status !== "paused") return timer
      if (timer.remainingMs <= 0) return expire(timer, now)
      return { ...updated, status: "running", endsAt: now + timer.remainingMs, expiredAt: null }
    case "pause": {
      if (timer.status !== "running") return timer
      const remainingMs = Math.max(0, (timer.endsAt ?? now) - now)
      if (remainingMs === 0) return expire(timer, now)
      return { ...updated, status: "paused", remainingMs, endsAt: null }
    }
    case "reset":
      return {
        ...updated,
        status: "idle",
        remainingMs: timer.durationMs,
        endsAt: null,
        expiredAt: null,
      }
    case "extend": {
      validateMinutes(action.minutes, 120)
      const extension = action.minutes * 60_000
      if (timer.status === "expired")
        return {
          ...updated,
          status: "paused",
          durationMs: timer.durationMs + extension,
          remainingMs: extension,
          endsAt: null,
          expiredAt: null,
        }
      return {
        ...updated,
        durationMs: timer.durationMs + extension,
        remainingMs: timer.status === "running" ? timer.remainingMs : timer.remainingMs + extension,
        endsAt: timer.status === "running" ? (timer.endsAt ?? now) + extension : null,
      }
    }
    case "setDuration": {
      validateMinutes(action.minutes, 1440)
      const durationMs = action.minutes * 60_000
      const currentRemaining =
        timer.status === "running" ? Math.max(0, (timer.endsAt ?? now) - now) : timer.remainingMs
      const elapsed = Math.max(0, timer.durationMs - currentRemaining)
      const remainingMs = Math.max(0, durationMs - elapsed)
      if (remainingMs === 0) return expire({ ...timer, durationMs }, now)
      return {
        ...updated,
        status: timer.status === "expired" ? "paused" : timer.status,
        durationMs,
        remainingMs,
        endsAt: timer.status === "running" ? now + remainingMs : null,
        expiredAt: null,
      }
    }
  }
}

export function expire(timer: PaperTimer, now: number): PaperTimer {
  return {
    ...timer,
    status: "expired",
    remainingMs: 0,
    endsAt: null,
    updatedAt: now,
    expiredAt: now,
    memoPromptSeq: timer.memoPromptSeq + 1,
  }
}

function validateMinutes(minutes: number, maximum: number): void {
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > maximum)
    fail("invalid_input", `Minutes must be positive and at most ${maximum}.`)
}

export interface TimerSchedulerEvents {
  expired(paperId: string, memoPromptSeq: number): void
}

/** Expire a running timer whose Host deadline has passed; otherwise return it unchanged. */
export function expireIfDue(timer: PaperTimer, now: number): PaperTimer {
  if (timer.status !== "running" || timer.endsAt === null || timer.endsAt > now) return timer
  return expire(timer, now)
}

/** One wake-up per running paper; overdue timers expire on activation. */
export class TimerScheduler {
  readonly #store: PaperStore
  readonly #clock: Clock
  readonly #events: TimerSchedulerEvents
  readonly #handles = new Map<string, ReturnType<typeof setTimeout>>()
  #disposed = false

  constructor(store: PaperStore, clock: Clock, events: TimerSchedulerEvents) {
    this.#store = store
    this.#clock = clock
    this.#events = events
  }

  /** Expire overdue records first, then schedule every running timer. */
  async resume(): Promise<void> {
    for (const record of this.#store.list()) {
      try {
        await this.#expireIfDue(record.summary.id)
      } catch {
        // One unreadable record must not stop the others from scheduling.
      }
    }
  }

  /** Apply a user timer action with Host timestamps. */
  async update(paperId: string, action: TimerAction): Promise<TimerWatchFrame> {
    const before = this.#store.get(paperId)
    if (before === undefined) fail("paper_not_found", "The paper is not in the library.")
    const frame = await this.#commit(paperId, (timer, now) => timerTransition(timer, action, now))
    if (frame.value.memoPromptSeq > before.timer.memoPromptSeq) {
      this.#events.expired(paperId, frame.value.memoPromptSeq)
    }
    return frame
  }

  async #commit(
    paperId: string,
    transition: (timer: PaperTimer, now: number) => PaperTimer,
  ): Promise<TimerWatchFrame> {
    let result: TimerWatchFrame | undefined
    await this.#store.update(
      paperId,
      (record) => ({ ...record, timer: transition(record.timer, this.#clock.now()) }),
      (record) => {
        result = {
          kind: "timer",
          paperId,
          revision: record.revision,
          serverNow: this.#clock.now(),
          value: record.timer,
        }
        return result
      },
    )
    if (result === undefined) throw new Error("Timer update did not commit.")
    this.#schedule(paperId)
    return result
  }

  async #expireIfDue(paperId: string): Promise<void> {
    const record = this.#store.get(paperId)
    if (record === undefined) return
    const timer = record.timer
    if (timer.status !== "running" || timer.endsAt === null) return
    if (timer.endsAt > this.#clock.now()) {
      this.#schedule(paperId)
      return
    }
    const frame = await this.#commit(paperId, expireIfDue)
    if (frame.value.memoPromptSeq > timer.memoPromptSeq) {
      this.#events.expired(paperId, frame.value.memoPromptSeq)
    }
  }

  #schedule(paperId: string): void {
    const old = this.#handles.get(paperId)
    if (old !== undefined) clearTimeout(old)
    this.#handles.delete(paperId)
    if (this.#disposed) return
    const timer = this.#store.get(paperId)?.timer
    if (timer === undefined || timer.status !== "running" || timer.endsAt === null) return
    const delay = Math.max(0, timer.endsAt - this.#clock.now())
    const handle = setTimeout(
      () => {
        this.#handles.delete(paperId)
        void this.#expireIfDue(paperId).catch(() => {})
      },
      Math.min(delay, 2_147_483_647),
    )
    ;(handle as { unref?: () => void }).unref?.()
    this.#handles.set(paperId, handle)
  }

  dispose(): void {
    this.#disposed = true
    for (const handle of this.#handles.values()) clearTimeout(handle)
    this.#handles.clear()
  }
}
