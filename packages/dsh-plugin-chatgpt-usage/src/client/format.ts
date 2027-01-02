import {
  DEVICE_CODE_TTL_MS,
  type UsageCredits,
  type UsageSnapshot,
  type UsageWindow,
} from "../shared/contract"
import type { Translate } from "./types"

export type Tone = "normal" | "warning" | "error"

export function orderedWindows(snapshot: UsageSnapshot): readonly UsageWindow[] {
  return snapshot.windows
    .map((window, index) => ({ window, index }))
    .sort(
      (left, right) =>
        right.window.usedPercent - left.window.usedPercent || left.index - right.index,
    )
    .map((entry) => entry.window)
}

export function primaryWindow(snapshot: UsageSnapshot): UsageWindow | null {
  return orderedWindows(snapshot)[0] ?? null
}

export function otherWindows(snapshot: UsageSnapshot): readonly UsageWindow[] {
  return orderedWindows(snapshot).slice(1)
}

export function orderedWindowsByDuration(snapshot: UsageSnapshot): readonly UsageWindow[] {
  return [...snapshot.windows].sort((left, right) => {
    if (left.durationMins === null) return right.durationMins === null ? 0 : 1
    if (right.durationMins === null) return -1
    return left.durationMins - right.durationMins
  })
}

export function percentOf(usedPercent: number): number {
  return Math.round(usedPercent)
}

export function toneOfPercent(percent: number): Tone {
  if (percent >= 100) return "error"
  if (percent >= 80) return "warning"
  return "normal"
}

export function windowLabel(durationMins: number | null, t: Translate): string {
  if (durationMins === 300) return t("window.fiveHours")
  if (durationMins === 10080) return t("window.sevenDays")
  if (durationMins === null || durationMins <= 0) return t("window.unknown")
  if (durationMins % 1440 === 0) {
    const days = durationMins / 1440
    return t(days === 1 ? "window.day" : "window.days", { days })
  }
  if (durationMins % 60 === 0) {
    const hours = durationMins / 60
    return t(hours === 1 ? "window.hour" : "window.hours", { hours })
  }
  return t(durationMins === 1 ? "window.minute" : "window.minutes", {
    minutes: durationMins,
  })
}

function padded(minutes: number): string {
  return String(minutes).padStart(2, "0")
}

export function formatTimeShort(ms: number, t: Translate): string {
  const totalMinutes = Math.max(1, Math.ceil(ms / 60_000))
  const totalHours = Math.floor(totalMinutes / 60)
  if (totalHours >= 24) {
    return t("time.short.daysHours", {
      days: Math.floor(totalHours / 24),
      hours: totalHours % 24,
    })
  }
  if (totalHours > 0) {
    return t("time.short.hoursMinutes", { hours: totalHours, minutes: padded(totalMinutes % 60) })
  }
  return t("time.short.minutes", { minutes: totalMinutes })
}

export function formatCountdown(ms: number, t: Translate): string {
  const clamped = Math.max(0, Math.min(ms, DEVICE_CODE_TTL_MS))
  const totalSeconds = Math.floor(clamped / 1000)
  if (totalSeconds < 60) return t("time.lessThanMinute")
  return t("time.short.minutes", { minutes: Math.floor(totalSeconds / 60) })
}

export function formatAbsoluteReset(epoch: number, locale?: string): string {
  const parts = new Intl.DateTimeFormat(locale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(epoch))
  const pick = (type: Intl.DateTimeFormatPartTypes): string => {
    const part = parts.find((candidate) => candidate.type === type)
    if (part === undefined) throw new Error(`The date format has no ${type} part`)
    return part.value
  }
  return `${pick("month")}/${pick("day")} ${pick("hour")}:${pick("minute")}`
}

export function formatAge(ms: number, t: Translate): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000))
  if (minutes < 60) return t("age.minutes", { minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t("age.hours", { hours })
  return t("age.days", { days: Math.floor(hours / 24) })
}

export function formatUpdated(observedAt: number, now: number, t: Translate): string {
  const age = Math.max(0, now - observedAt)
  if (age < 60_000) return t("popover.updatedJustNow")
  return t("popover.updated", { age: formatAge(age, t) })
}

export function formatTooltipUpdated(observedAt: number, now: number, t: Translate): string {
  const age = Math.max(0, now - observedAt)
  if (age < 60_000) return t("bar.tooltip.updatedJustNow")
  return t("bar.tooltip.updated", { age: formatAge(age, t) })
}

export function timeLeftLabel(resetsAt: number | null, now: number, t: Translate): string {
  if (resetsAt === null || resetsAt <= now) return t("value.none")
  return formatTimeShort(resetsAt - now, t)
}

export function resetTimeLabel(
  resetsAt: number | null,
  now: number,
  locale: string | undefined,
  t: Translate,
): string {
  if (resetsAt === null || resetsAt <= now) return t("value.none")
  return formatAbsoluteReset(resetsAt, locale)
}

export function formatPlan(planType: string | null): string | null {
  if (planType === null || planType.trim() === "") return null
  const words = planType.split("_").filter((word) => word !== "")
  if (words.length === 0) return null
  return words
    .map((word, index) => (index === 0 ? `${word.charAt(0).toUpperCase()}${word.slice(1)}` : word))
    .join(" ")
}

export function creditsValue(credits: UsageCredits | null, t: Translate): string | null {
  if (credits === null || !credits.hasCredits) return null
  if (credits.unlimited) return t("credits.unlimited")
  return credits.balance ?? t("value.unknown")
}
