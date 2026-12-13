import type { PaperTimer } from "../../shared/model"
import { createSnapshotStore } from "./store"

export interface ClockSnapshot {
  readonly localNow: number
  /** Host epoch minus local epoch, estimated from the latest Host snapshot. */
  readonly hostOffsetMs: number
}

export function createClockStore(now: () => number = Date.now, stepMs = 1000) {
  const store = createSnapshotStore<ClockSnapshot>({ localNow: now(), hostOffsetMs: 0 })
  let timer: ReturnType<typeof setInterval> | undefined
  let listeners = 0
  const stopTicking = (): void => {
    if (timer !== undefined) clearInterval(timer)
    timer = undefined
  }
  return {
    ...store,
    subscribe(listener: () => void) {
      const dispose = store.subscribe(listener)
      listeners += 1
      if (timer === undefined) {
        store.update((state) => ({ ...state, localNow: now() }))
        timer = setInterval(() => store.update((state) => ({ ...state, localNow: now() })), stepMs)
      }
      let active = true
      return () => {
        if (!active) return
        active = false
        dispose()
        listeners -= 1
        if (listeners === 0) stopTicking()
      }
    },
    observeServer(serverNow: number) {
      store.update((state) => ({ ...state, hostOffsetMs: serverNow - now(), localNow: now() }))
    },
    dispose: stopTicking,
  }
}

export type ClockStore = ReturnType<typeof createClockStore>

export function remainingTimerMs(timer: PaperTimer, clock: ClockSnapshot): number {
  if (timer.status !== "running" || timer.endsAt === null) return Math.max(0, timer.remainingMs)
  return Math.max(0, timer.endsAt - (clock.localNow + clock.hostOffsetMs))
}

export function formatTimer(milliseconds: number): string {
  const seconds = Math.ceil(Math.max(0, milliseconds) / 1000)
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`
}
