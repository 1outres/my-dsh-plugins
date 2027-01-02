import { describe, expect, it, vi } from "vitest"
import { createUsageBridge } from "../src/client/bridge"
import type {
  ClientContext,
  RemoteUsageResult,
  UsageRemote,
  UsageStreamHandle,
} from "../src/client/types"
import type { UsageStatus, UsageStreamState } from "../src/shared/contract"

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

interface ControlledStream {
  handle: UsageStreamHandle
  push(item: UsageStreamState): void
  end(): void
  fail(error: unknown): void
  readonly disposed: boolean
}

function controlledStream(): ControlledStream {
  const queue: UsageStreamState[] = []
  let error: unknown
  let ended = false
  let disposed = false
  let wake: (() => void) | undefined
  const kick = (): void => {
    const resolve = wake
    wake = undefined
    resolve?.()
  }
  const iterator: AsyncIterator<UsageStreamState> = {
    async next() {
      while (queue.length === 0 && error === undefined && !ended && !disposed) {
        await new Promise<void>((resolve) => {
          wake = resolve
        })
      }
      if (error !== undefined) {
        const thrown = error
        error = undefined
        throw thrown
      }
      const item = queue.shift()
      if (item !== undefined) return { done: false, value: item }
      return { done: true, value: undefined }
    },
  }
  const handle: UsageStreamHandle = {
    [Symbol.asyncIterator]() {
      return iterator
    },
    dispose() {
      disposed = true
      kick()
    },
  }
  return {
    handle,
    push(item) {
      queue.push(item)
      kick()
    },
    end() {
      ended = true
      kick()
    },
    fail(thrown) {
      error = thrown
      kick()
    },
    get disposed() {
      return disposed
    },
  }
}

function harness(
  overrides: {
    mount?: () => Promise<() => Promise<void>>
    streamItems?: (index: number) => readonly UsageStreamState[]
  } = {},
) {
  const streams: ControlledStream[] = []
  const mount = vi.fn(overrides.mount ?? (async () => async () => {}))
  const success = async (): Promise<RemoteUsageResult<UsageStatus | null>> => ({
    ok: true,
    value: STATUS,
  })
  const actions = {
    refresh: vi.fn(success),
    openPopover: vi.fn(success),
    startLogin: vi.fn(success),
    cancelLogin: vi.fn(success),
    logout: vi.fn(success),
  }
  const remote: UsageRemote = {
    snapshots() {
      const stream = controlledStream()
      streams.push(stream)
      if (overrides.streamItems !== undefined) {
        for (const item of overrides.streamItems(streams.length - 1)) stream.push(item)
        stream.end()
      }
      return stream.handle
    },
    ...actions,
  }
  const ctx = {
    effect: () => {},
    get: (name: string) => (name === "remote:chatgptUsage" ? remote : undefined),
    slots: { inject: () => () => {}, register: () => () => {} },
    locale: { register: () => () => {}, bind: () => (key: string) => key },
    remote: { $mount: mount },
  } as unknown as ClientContext
  return { ctx, streams, mount, actions }
}

describe("createUsageBridge", () => {
  it("mounts the contribution and follows the stream", async () => {
    const test = harness()
    const bridge = createUsageBridge(test.ctx)
    await vi.waitFor(() => expect(test.streams).toHaveLength(1))
    expect(test.mount).toHaveBeenCalledTimes(1)
    test.streams[0]?.push({ kind: "empty" })
    await vi.waitFor(() =>
      expect(bridge.store.getSnapshot()).toEqual({ connected: true, status: null }),
    )
    test.streams[0]?.push({ kind: "status", status: STATUS })
    await vi.waitFor(() =>
      expect(bridge.store.getSnapshot()).toEqual({ connected: true, status: STATUS }),
    )
    bridge.dispose()
    expect(test.streams[0]?.disposed).toBe(true)
  })

  it("stays hidden when the contribution cannot be mounted", async () => {
    const test = harness({ mount: async () => Promise.reject(new Error("no host")) })
    const bridge = createUsageBridge(test.ctx)
    await vi.waitFor(() => expect(test.mount).toHaveBeenCalledTimes(1))
    expect(test.streams).toHaveLength(0)
    expect(bridge.store.getSnapshot()).toEqual({ connected: false, status: null })
    bridge.dispose()
  })

  it("reconnects after the stream ends", async () => {
    const test = harness()
    const bridge = createUsageBridge(test.ctx, { baseDelayMs: 5 })
    await vi.waitFor(() => expect(test.streams).toHaveLength(1))
    test.streams[0]?.push({ kind: "empty" })
    await vi.waitFor(() => expect(bridge.store.getSnapshot().connected).toBe(true))
    test.streams[0]?.end()
    await vi.waitFor(() => expect(test.streams).toHaveLength(2))
    bridge.dispose()
  })

  it("unwraps each action result and stores the returned status", async () => {
    const test = harness()
    const bridge = createUsageBridge(test.ctx)
    await expect(bridge.refresh()).resolves.toEqual({ ok: true, status: STATUS })
    await expect(bridge.openPopover()).resolves.toEqual({ ok: true, status: STATUS })
    await expect(bridge.startLogin()).resolves.toEqual({ ok: true, status: STATUS })
    await expect(bridge.cancelLogin()).resolves.toEqual({ ok: true, status: STATUS })
    await expect(bridge.logout()).resolves.toEqual({ ok: true, status: STATUS })
    expect(test.actions.refresh).toHaveBeenCalledTimes(1)
    expect(test.actions.openPopover).toHaveBeenCalledTimes(1)
    expect(test.actions.startLogin).toHaveBeenCalledTimes(1)
    expect(test.actions.cancelLogin).toHaveBeenCalledTimes(1)
    expect(test.actions.logout).toHaveBeenCalledTimes(1)
    expect(bridge.store.getSnapshot()).toEqual({ connected: true, status: STATUS })
  })

  it("reports an action failure and a transport failure", async () => {
    const test = harness()
    const bridge = createUsageBridge(test.ctx)
    test.actions.refresh.mockResolvedValueOnce({ ok: false, error: { message: "refused" } })
    await expect(bridge.refresh()).resolves.toEqual({ ok: false, message: "refused" })
    test.actions.refresh.mockRejectedValueOnce(new Error("offline"))
    await expect(bridge.refresh()).resolves.toEqual({ ok: false, message: "offline" })
    bridge.dispose()
  })

  it("backs off from the base delay to the cap", async () => {
    vi.useFakeTimers()
    try {
      const test = harness({ streamItems: () => [] })
      const bridge = createUsageBridge(test.ctx, { baseDelayMs: 100, maxDelayMs: 400 })
      await vi.advanceTimersByTimeAsync(0)
      expect(test.streams).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(99)
      expect(test.streams).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(test.streams).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(199)
      expect(test.streams).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(1)
      expect(test.streams).toHaveLength(3)
      await vi.advanceTimersByTimeAsync(399)
      expect(test.streams).toHaveLength(3)
      await vi.advanceTimersByTimeAsync(1)
      expect(test.streams).toHaveLength(4)
      await vi.advanceTimersByTimeAsync(400)
      expect(test.streams).toHaveLength(5)
      bridge.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it("stops reconnecting and clears the row when disposed", async () => {
    const test = harness()
    const bridge = createUsageBridge(test.ctx, { baseDelayMs: 5 })
    await vi.waitFor(() => expect(test.streams).toHaveLength(1))
    test.streams[0]?.push({ kind: "status", status: STATUS })
    await vi.waitFor(() => expect(bridge.store.getSnapshot().status).toBe(STATUS))
    bridge.dispose()
    expect(bridge.store.getSnapshot()).toEqual({ connected: false, status: null })
    expect(test.streams[0]?.disposed).toBe(true)
  })
})
