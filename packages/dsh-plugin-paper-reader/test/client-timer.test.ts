import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { PaperReaderBridge } from "../src/client/bridge"
import { createPaperReaderController } from "../src/client/controller"
import {
  createExpiryNotifier,
  type NotificationConstructorFace,
  requestNotificationPermission,
} from "../src/client/notifications"
import { createClockStore, formatTimer, remainingTimerMs } from "../src/client/state/clock"
import { createTimerActions, TimerView } from "../src/client/TimerView"
import type { PaperTimer, TimerWatchFrame } from "../src/shared/model"
import {
  detail,
  fakeBridge,
  memoryStorage,
  NOW,
  ok,
  PAPER_ID,
  TIMER,
  translate,
} from "./client-support"

afterEach(() => {
  vi.useRealTimers()
})

const running: PaperTimer = {
  ...TIMER,
  status: "running",
  endsAt: NOW + 90_000,
  remainingMs: 120_000,
}

function notifications(permission: NotificationPermission) {
  const created: { title: string; options?: NotificationOptions }[] = []
  const requestPermission = vi.fn(async () => "granted" as NotificationPermission)
  const face = class {
    static permission = permission
    static requestPermission = requestPermission
    constructor(title: string, options?: NotificationOptions) {
      created.push({ title, options })
    }
  } as unknown as NotificationConstructorFace
  return { face, created, requestPermission }
}

describe("countdown", () => {
  it("uses the Host offset and endsAt while running", () => {
    const clock = { localNow: NOW - 5_000 + 30_000, hostOffsetMs: 5_000 }
    expect(remainingTimerMs(running, clock)).toBe(60_000)
    expect(remainingTimerMs(running, { localNow: NOW + 200_000, hostOffsetMs: 0 })).toBe(0)
  })

  it("uses the persisted remaining time when not running", () => {
    const paused = { ...TIMER, status: "paused" as const, remainingMs: 42_000 }
    expect(remainingTimerMs(paused, { localNow: 0, hostOffsetMs: 99 })).toBe(42_000)
  })

  it("formats minutes, hours, and rounds up partial seconds", () => {
    expect(formatTimer(60 * 60_000)).toBe("1:00:00")
    expect(formatTimer(59 * 60_000 + 1)).toBe("59:01")
    expect(formatTimer(0)).toBe("00:00")
    expect(formatTimer(-5)).toBe("00:00")
  })

  it("estimates the offset from serverNow and ticks once per second while observed", () => {
    vi.useFakeTimers()
    let local = 1_000
    const clock = createClockStore(() => local)
    clock.observeServer(11_000)
    expect(clock.getSnapshot().hostOffsetMs).toBe(10_000)
    const listener = vi.fn()
    const stop = clock.subscribe(listener)
    local = 2_000
    vi.advanceTimersByTime(1_000)
    expect(clock.getSnapshot().localNow).toBe(2_000)
    stop()
    local = 9_000
    vi.advanceTimersByTime(5_000)
    expect(clock.getSnapshot().localNow).toBe(2_000)
    clock.dispose()
  })
})

describe("timer actions", () => {
  function setup() {
    const frame: TimerWatchFrame = {
      kind: "timer",
      paperId: PAPER_ID,
      revision: 4,
      serverNow: NOW,
      value: running,
    }
    const updateTimer = vi.fn(async () => ok(frame)) as PaperReaderBridge["updateTimer"]
    const onFrame = vi.fn()
    const requestPermission = vi.fn()
    const actions = createTimerActions({
      bridge: { updateTimer },
      paperId: PAPER_ID,
      onFrame,
      onError: vi.fn(),
      requestPermission,
    })
    return { actions, updateTimer, onFrame, requestPermission, frame }
  }

  it("requests notification permission synchronously only from Start", async () => {
    const { actions, updateTimer, onFrame, requestPermission, frame } = setup()
    const pending = actions.start()
    expect(requestPermission).toHaveBeenCalledTimes(1)
    await pending
    expect(updateTimer).toHaveBeenCalledWith(PAPER_ID, { kind: "start" })
    expect(onFrame).toHaveBeenCalledWith(frame)
    await actions.pause()
    await actions.extend()
    await actions.reset()
    expect(requestPermission).toHaveBeenCalledTimes(1)
  })

  it("sends Host actions for pause, extend +10, reset, and duration", async () => {
    const { actions, updateTimer } = setup()
    await actions.pause()
    await actions.extend()
    await actions.reset()
    await actions.setDuration(45)
    await actions.setDuration(0)
    await actions.setDuration(Number.NaN)
    expect(vi.mocked(updateTimer).mock.calls.map((call) => call[1])).toEqual([
      { kind: "pause" },
      { kind: "extend", minutes: 10 },
      { kind: "reset" },
      { kind: "setDuration", minutes: 45 },
    ])
  })

  it("reports Host failures", async () => {
    const onError = vi.fn()
    const actions = createTimerActions({
      bridge: {
        updateTimer: async () => ({
          status: "error",
          error: { code: "invalid_input", message: "bad" },
        }),
      },
      paperId: PAPER_ID,
      onFrame: vi.fn(),
      onError,
      requestPermission: vi.fn(),
    })
    await actions.extend()
    expect(onError).toHaveBeenCalledWith("bad")
  })

  it("only asks the browser when permission is still default", async () => {
    const pending = notifications("default")
    expect(await requestNotificationPermission(pending.face)).toBe("granted")
    expect(pending.requestPermission).toHaveBeenCalledTimes(1)
    const denied = notifications("denied")
    expect(await requestNotificationPermission(denied.face)).toBe("denied")
    expect(denied.requestPermission).not.toHaveBeenCalled()
    expect(await requestNotificationPermission(undefined)).toBeUndefined()
  })
})

describe("expiry notification", () => {
  it("baselines the first observation and notifies exactly once per new seq", () => {
    const layout = { selectPanel: vi.fn() }
    const onMemoFocus = vi.fn()
    const browser = notifications("granted")
    const notifier = createExpiryNotifier({
      layout,
      t: translate,
      onMemoFocus,
      notifications: browser.face,
    })
    expect(notifier.observe(PAPER_ID, { ...TIMER, memoPromptSeq: 2, status: "expired" })).toBe(
      false,
    )
    expect(notifier.observe(PAPER_ID, { ...TIMER, memoPromptSeq: 3, status: "expired" })).toBe(true)
    expect(notifier.observe(PAPER_ID, { ...TIMER, memoPromptSeq: 3, status: "expired" })).toBe(
      false,
    )
    expect(layout.selectPanel).toHaveBeenCalledWith("paper-reader")
    expect(layout.selectPanel).toHaveBeenCalledTimes(1)
    expect(onMemoFocus).toHaveBeenCalledTimes(1)
    expect(browser.created).toHaveLength(1)
    expect(browser.created[0]?.options?.body).toBe(translate("timeExpired"))
    expect(browser.requestPermission).not.toHaveBeenCalled()
  })

  it("still opens the memo without a browser notification when permission is missing", () => {
    const browser = notifications("default")
    const onMemoFocus = vi.fn()
    const notifier = createExpiryNotifier({
      layout: { selectPanel: vi.fn() },
      t: translate,
      onMemoFocus,
      notifications: browser.face,
    })
    notifier.observe(PAPER_ID, TIMER)
    notifier.observe(PAPER_ID, { ...TIMER, memoPromptSeq: 1 })
    expect(onMemoFocus).toHaveBeenCalledTimes(1)
    expect(browser.created).toHaveLength(0)
    expect(browser.requestPermission).not.toHaveBeenCalled()
  })

  it("opens the panel and focuses the memo through the controller, not again after reload", () => {
    const storage = memoryStorage({ "paper-reader.selected-paper.v1": PAPER_ID })
    const run = () => {
      const bridge = fakeBridge()
      const layout = { selectPanel: vi.fn() }
      const instance = createPaperReaderController({
        bridge,
        layout,
        t: translate,
        storage,
        notifications: undefined,
      })
      instance.start()
      return { bridge, layout, instance }
    }
    const first = run()
    first.instance.preferences.setMemoOpen(false)
    first.bridge.paperWatches[0]?.emit({ kind: "detail", value: detail({ timer: running }) })
    expect(first.layout.selectPanel).not.toHaveBeenCalled()
    const expired = {
      ...TIMER,
      status: "expired" as const,
      remainingMs: 0,
      memoPromptSeq: 1,
      expiredAt: NOW,
    }
    const frame = {
      kind: "timer" as const,
      paperId: PAPER_ID,
      revision: 9,
      serverNow: NOW,
      value: expired,
    }
    first.bridge.paperWatches[0]?.emit(frame)
    first.bridge.paperWatches[0]?.emit({ ...frame, revision: 10, value: { ...expired } })
    expect(first.layout.selectPanel).toHaveBeenCalledTimes(1)
    expect(first.instance.preferences.getSnapshot()).toMatchObject({
      memoOpen: true,
      memoFocusSeq: 1,
    })
    first.instance.dispose()

    const reloaded = run()
    reloaded.bridge.paperWatches[0]?.emit({ kind: "detail", value: detail({ timer: expired }) })
    expect(reloaded.layout.selectPanel).not.toHaveBeenCalled()
    reloaded.instance.dispose()
  })
})

describe("timer view", () => {
  function render(timer: PaperTimer) {
    const clock = createClockStore(() => NOW)
    return renderToStaticMarkup(
      createElement(TimerView, {
        paperId: PAPER_ID,
        timer,
        clock,
        bridge: fakeBridge(),
        onFrame: () => {},
        onError: () => {},
        onOpenMemo: () => {},
        t: translate,
      }),
    )
  }

  it("shows the Host-derived countdown and Pause while running", () => {
    const html = render(running)
    expect(html).toContain("01:30")
    expect(html).toContain(translate("timerPause"))
    expect(html).toContain(translate("timerExtend"))
    expect(html).not.toContain(translate("timeExpired"))
  })

  it("shows Start for an idle 60-minute timer", () => {
    const html = render(TIMER)
    expect(html).toContain("1:00:00")
    expect(html).toContain(translate("timerStart"))
    expect(html).toContain(translate("timerIdle"))
  })

  it("shows the in-panel expiry notice with a memo action", () => {
    const html = render({ ...TIMER, status: "expired", remainingMs: 0, memoPromptSeq: 1 })
    expect(html).toContain(translate("timeExpired"))
    expect(html).toContain(translate("openMemo"))
    expect(html).toContain('role="alert"')
  })
})
