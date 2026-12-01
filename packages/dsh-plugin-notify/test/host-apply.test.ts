import { describe, expect, it, vi } from "vitest"
import type { MuteRegistry, NotifyMute } from "../src/shared/mute"

const installPush = vi.hoisted(() =>
  vi.fn(async (_ctx: unknown, _config: unknown, _mute: MuteRegistry) => {}),
)

vi.mock("../src/host/push/install", () => ({ installPush }))

const { apply } = await import("../src/index")

function hostContext() {
  const provided = new Map<string, unknown>()
  const ctx = {
    fiber: {},
    logger: { warn: vi.fn() },
    provide: (name: string, value: unknown) => {
      provided.set(name, value)
      return () => {
        provided.delete(name)
      }
    },
    inject: (_names: string[], callback: (child: unknown) => void) => callback(ctx),
    effect: (effect: () => unknown) => effect(),
    settings: { configure: () => () => {} },
  }
  return { ctx, provided }
}

describe("notify Host half", () => {
  it("provides the notifyMute service and hands its rules to push", () => {
    const { ctx, provided } = hostContext()

    apply(ctx as never, {} as never)

    const service = provided.get("notifyMute") as NotifyMute
    expect(typeof service.mute).toBe("function")
    const mute = installPush.mock.calls[0]?.[2]
    if (mute === undefined) throw new Error("push was not installed")
    service.mute({ sessions: { getSnapshot: () => new Set(["bot"]) }, kinds: ["completion"] })
    expect(mute.allows("bot", "completion")).toBe(false)
    expect(mute.allows("bot", "approval")).toBe(true)
  })
})
