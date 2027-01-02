import { describe, expect, it } from "vitest"
import {
  creditsValue,
  formatAbsoluteReset,
  formatAge,
  formatCountdown,
  formatPlan,
  formatTimeShort,
  formatTooltipUpdated,
  formatUpdated,
  orderedWindows,
  orderedWindowsByDuration,
  otherWindows,
  percentOf,
  primaryWindow,
  resetTimeLabel,
  timeLeftLabel,
  toneOfPercent,
  windowLabel,
} from "../src/client/format"
import { en, ja } from "../src/client/i18n"
import type { UsageSnapshot } from "../src/shared/contract"

function translator(dict: Record<string, string>) {
  return (key: string, params?: Record<string, unknown>): string => {
    let text = dict[key] ?? key
    for (const [name, value] of Object.entries(params ?? {})) {
      text = text.replaceAll(`{${name}}`, String(value))
    }
    return text
  }
}

const t = translator(en)
const japanese = translator(ja)
const NOW = new Date(2026, 10, 23, 19, 0).getTime()
const HOUR = 3_600_000
const MINUTE = 60_000

const SNAPSHOT: UsageSnapshot = {
  observedAt: NOW - 3 * MINUTE,
  windows: [
    { usedPercent: 18, durationMins: 10080, resetsAt: NOW + 2 * HOUR },
    { usedPercent: 42, durationMins: 300, resetsAt: NOW + 2 * HOUR + 13 * MINUTE },
  ],
  credits: { hasCredits: true, unlimited: false, balance: "12.5" },
  planType: "pro",
}

describe("window selection", () => {
  it("puts the most used window first", () => {
    expect(orderedWindows(SNAPSHOT).map((window) => window.usedPercent)).toEqual([42, 18])
    expect(primaryWindow(SNAPSHOT)?.durationMins).toBe(300)
    expect(otherWindows(SNAPSHOT).map((window) => window.usedPercent)).toEqual([18])
  })

  it("orders windows by duration for the popover and puts unknown durations last", () => {
    expect(
      orderedWindowsByDuration({
        ...SNAPSHOT,
        windows: [
          { usedPercent: 1, durationMins: null, resetsAt: null },
          { usedPercent: 2, durationMins: 10080, resetsAt: null },
          { usedPercent: 3, durationMins: 300, resetsAt: null },
        ],
      }).map((window) => window.durationMins),
    ).toEqual([300, 10080, null])
  })

  it("rounds a percent and maps high use to a tone", () => {
    expect(percentOf(42.4)).toBe(42)
    expect(toneOfPercent(10)).toBe("normal")
    expect(toneOfPercent(80)).toBe("warning")
    expect(toneOfPercent(100)).toBe("error")
  })
})

describe("window names", () => {
  it("names the common windows and others from their duration", () => {
    expect(windowLabel(300, t)).toBe("5 hours")
    expect(windowLabel(10080, t)).toBe("7 days")
    expect(windowLabel(180, t)).toBe("3 hours")
    expect(windowLabel(60, t)).toBe("1 hour")
    expect(windowLabel(1440, t)).toBe("1 day")
    expect(windowLabel(2880, t)).toBe("2 days")
    expect(windowLabel(90, t)).toBe("90 minutes")
    expect(windowLabel(null, t)).toBe("Usage window")
    expect(windowLabel(300, japanese)).toBe("5時間")
    expect(windowLabel(10080, japanese)).toBe("7日")
    expect(windowLabel(180, japanese)).toBe("3時間")
    expect(windowLabel(90, japanese)).toBe("90分")
  })
})

describe("times and ages", () => {
  it("writes compact time left in both languages", () => {
    expect(formatTimeShort(4 * 24 * HOUR + 6 * HOUR, t)).toBe("4d 6h")
    expect(formatTimeShort(2 * HOUR + 13 * MINUTE, t)).toBe("2h 13m")
    expect(formatTimeShort(13 * MINUTE, t)).toBe("13m")
    expect(formatTimeShort(13 * MINUTE, japanese)).toBe("13分")
  })

  it("writes the local absolute reset time", () => {
    const local = new Date(2026, 10, 23, 19, 59).getTime()
    expect(formatAbsoluteReset(local, "en-US")).toBe("11/23 19:59")
  })

  it("counts the device-code time down, clamped to fifteen minutes and rounded down", () => {
    expect(formatCountdown(15 * MINUTE, t)).toBe("15m")
    expect(formatCountdown(16 * MINUTE, t)).toBe("15m")
    expect(formatCountdown(14 * MINUTE + 59_000, t)).toBe("14m")
    expect(formatCountdown(MINUTE, t)).toBe("1m")
    expect(formatCountdown(59_000, t)).toBe("less than a minute")
    expect(formatCountdown(59_000, japanese)).toBe("1分未満")
  })

  it("writes ages and updated lines", () => {
    expect(formatAge(3 * MINUTE, t)).toBe("3m")
    expect(formatAge(2 * HOUR, japanese)).toBe("2時間")
    expect(formatAge(2 * 24 * HOUR, t)).toBe("2d")
    expect(formatUpdated(NOW - 20_000, NOW, t)).toBe("updated just now")
    expect(formatUpdated(NOW - 3 * MINUTE, NOW, t)).toBe("updated 3m ago")
    expect(formatTooltipUpdated(NOW - 20_000, NOW, t)).toBe("updated just now")
    expect(formatTooltipUpdated(NOW - 3 * MINUTE, NOW, japanese)).toBe("3分前に更新")
  })

  it("shows a dash for a missing or passed reset", () => {
    expect(timeLeftLabel(NOW + HOUR, NOW, t)).toBe("1h 00m")
    expect(timeLeftLabel(NOW - 1, NOW, t)).toBe("—")
    expect(timeLeftLabel(null, NOW, t)).toBe("—")
    expect(resetTimeLabel(NOW + HOUR, NOW, "en-US", t)).toBe("11/23 20:00")
    expect(resetTimeLabel(NOW - 1, NOW, "en-US", t)).toBe("—")
    expect(resetTimeLabel(null, NOW, "en-US", t)).toBe("—")
  })
})

describe("plan and credits", () => {
  it("formats a plan type", () => {
    expect(formatPlan("pro")).toBe("Pro")
    expect(formatPlan("self_serve_business_prolite")).toBe("Self serve business prolite")
    expect(formatPlan(null)).toBeNull()
    expect(formatPlan("")).toBeNull()
  })

  it("shows credits only when the account has them", () => {
    expect(creditsValue({ hasCredits: true, unlimited: false, balance: "12.5" }, t)).toBe("12.5")
    expect(creditsValue({ hasCredits: true, unlimited: true, balance: null }, t)).toBe("Unlimited")
    expect(creditsValue({ hasCredits: true, unlimited: false, balance: null }, t)).toBe("unknown")
    expect(creditsValue({ hasCredits: false, unlimited: false, balance: "1" }, t)).toBeNull()
    expect(creditsValue(null, t)).toBeNull()
  })
})
