import { afterEach, describe, expect, it, vi } from "vitest"
import { SubscriptionSettingsController } from "../../src/client/controller"
import type { RemoteResult, SubscriptionRemote } from "../../src/client/types"
import type { SubscriptionStatus } from "../../src/contract"

function status(
  state: SubscriptionStatus["state"],
  overrides: Partial<SubscriptionStatus> = {},
): SubscriptionStatus {
  return {
    state,
    email: state === "signed-in" ? "user@example.com" : null,
    pending:
      state === "signing-in"
        ? { authorizeUrl: "https://auth.openai.com/x", listening: true, expiresAt: 1 }
        : null,
    completing: false,
    hasSavedAccount: state !== "signed-out",
    models: [],
    hiddenModels: [],
    modelsError: null,
    lastError: null,
    notice: null,
    ...overrides,
  }
}

function ok(value: SubscriptionStatus): RemoteResult<SubscriptionStatus> {
  return { ok: true, value }
}

function failure(message: string): RemoteResult<SubscriptionStatus> {
  return { ok: false, error: { code: "remote", message } }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function remote(results: RemoteResult<SubscriptionStatus>[]) {
  let index = 0
  const next = () => {
    const result = results[Math.min(index++, results.length - 1)]
    if (result === undefined) throw new Error("missing status result")
    return result
  }
  return {
    status: vi.fn(async () => next()),
    startSignIn: vi.fn(async () => ok(status("signing-in"))),
    completeSignIn: vi.fn(async () => ok(status("signed-in"))),
    cancelSignIn: vi.fn(async () => ok(status("signed-out"))),
    signOut: vi.fn(async () => ok(status("signed-out"))),
    refreshModels: vi.fn(async () => ok(status("signed-in"))),
  }
}

function controllerWith(results: RemoteResult<SubscriptionStatus>[], pollIntervalMs = 2000) {
  const mock = remote(results)
  const controller = new SubscriptionSettingsController({
    remote: mock as unknown as SubscriptionRemote,
    pollIntervalMs,
  })
  return { controller, remote: mock }
}

afterEach(() => {
  vi.useRealTimers()
})

describe("subscription settings controller", () => {
  it("loads the status at start", async () => {
    const { controller } = controllerWith([ok(status("signed-in"))])
    await controller.start()
    expect(controller.getSnapshot()).toEqual({
      status: status("signed-in"),
      loading: false,
      error: null,
      callbackUrl: "",
      confirmingSignOut: false,
      busy: false,
      refreshing: false,
    })
  })

  it("reports a remote failure without losing the page", async () => {
    const { controller } = controllerWith([failure("offline")])
    await controller.start()
    expect(controller.getSnapshot()).toMatchObject({
      status: null,
      loading: false,
      error: "offline",
    })
  })

  it("reports a thrown transport failure", async () => {
    const { controller, remote } = controllerWith([ok(status("signed-out"))])
    remote.status.mockRejectedValueOnce(new Error("no connection"))
    await controller.start()
    expect(controller.getSnapshot().error).toBe("no connection")
  })

  it("calls each remote action and publishes the new status", async () => {
    const { controller, remote } = controllerWith([ok(status("signed-out"))])
    await controller.start()
    expect(await controller.startSignIn("saved")).toBe(true)
    expect(remote.startSignIn).toHaveBeenCalledWith("saved")
    expect(controller.getSnapshot().status?.state).toBe("signing-in")
    expect(await controller.completeSignIn("http://127.0.0.1:1455/auth/callback")).toBe(true)
    expect(remote.completeSignIn).toHaveBeenCalledWith("http://127.0.0.1:1455/auth/callback")
    expect(controller.getSnapshot().status?.state).toBe("signed-in")
    expect(await controller.cancelSignIn()).toBe(true)
    expect(remote.cancelSignIn).toHaveBeenCalled()
    expect(await controller.signOut()).toBe(true)
    expect(remote.signOut).toHaveBeenCalled()
    expect(await controller.refreshModels()).toBe(true)
    expect(remote.refreshModels).toHaveBeenCalled()
  })

  it("returns false and keeps the error when an action fails", async () => {
    const { controller, remote } = controllerWith([ok(status("signed-out"))])
    await controller.start()
    remote.signOut.mockResolvedValueOnce(failure("denied"))
    expect(await controller.signOut()).toBe(false)
    expect(controller.getSnapshot().error).toBe("denied")
    expect(controller.getSnapshot().status?.state).toBe("signed-out")
  })

  it("keeps the pasted url on every poll while the attempt is open, whatever the error", async () => {
    const url = "http://127.0.0.1:1455/auth/callback?code=abc&state=1"
    for (const lastError of [
      null,
      "callback-invalid",
      "state-mismatch",
      "token-exchange-failed",
      "storage-failed",
    ] as const) {
      const { controller, remote } = controllerWith([ok(status("signing-in"))])
      await controller.start()
      controller.setCallbackUrl(url)
      remote.status.mockResolvedValueOnce(ok(status("signing-in", { lastError })))
      await controller.refresh()
      expect(controller.getSnapshot().callbackUrl).toBe(url)
    }
    {
      const { controller, remote } = controllerWith([ok(status("signing-in"))])
      await controller.start()
      controller.setCallbackUrl(url)
      remote.status.mockResolvedValueOnce(
        ok(
          status("signing-in", {
            pending: null,
            completing: true,
            lastError: "storage-failed",
          }),
        ),
      )
      await controller.refresh()
      expect(controller.getSnapshot().callbackUrl).toBe(url)
    }
  })

  it("clears the pasted url on success, attempt end, cancel and a new start", async () => {
    const url = "http://127.0.0.1:1455/auth/callback?code=abc&state=1"
    {
      const { controller } = controllerWith([ok(status("signing-in"))])
      await controller.start()
      controller.setCallbackUrl(url)
      await controller.submitCallback()
      expect(controller.getSnapshot().callbackUrl).toBe("")
    }
    {
      const { controller, remote } = controllerWith([ok(status("signing-in"))])
      await controller.start()
      controller.setCallbackUrl(url)
      remote.completeSignIn.mockResolvedValueOnce(
        ok(status("signed-out", { lastError: "plan-not-granted" })),
      )
      await controller.submitCallback()
      expect(controller.getSnapshot().callbackUrl).toBe("")
    }
    {
      const { controller } = controllerWith([ok(status("signing-in"))])
      await controller.start()
      controller.setCallbackUrl(url)
      await controller.cancelSignIn()
      expect(controller.getSnapshot().callbackUrl).toBe("")
    }
    {
      const { controller } = controllerWith([ok(status("signing-in"))])
      await controller.start()
      controller.setCallbackUrl(url)
      await controller.startSignIn("new")
      expect(controller.getSnapshot().callbackUrl).toBe("")
    }
    {
      const { controller } = controllerWith([ok(status("signing-in"))])
      await controller.start()
      controller.setCallbackUrl(url)
      await controller.signOut()
      expect(controller.getSnapshot().callbackUrl).toBe("")
    }
  })

  it("keeps the pasted url when the completion request fails in transport", async () => {
    const { controller, remote } = controllerWith([ok(status("signing-in"))])
    await controller.start()
    controller.setCallbackUrl("http://127.0.0.1:1455/auth/callback?code=abc")
    remote.completeSignIn.mockResolvedValueOnce(failure("offline"))
    expect(await controller.submitCallback()).toBe(false)
    expect(controller.getSnapshot().callbackUrl).toBe(
      "http://127.0.0.1:1455/auth/callback?code=abc",
    )
  })

  it("ignores a second submit while a completion is in flight", async () => {
    const { controller, remote } = controllerWith([ok(status("signing-in"))])
    await controller.start()
    controller.setCallbackUrl("http://127.0.0.1:1455/auth/callback?code=abc")
    const gate = deferred<RemoteResult<SubscriptionStatus>>()
    remote.completeSignIn.mockReturnValueOnce(gate.promise)
    const first = controller.submitCallback()
    expect(controller.getSnapshot().busy).toBe(true)
    expect(await controller.submitCallback()).toBe(false)
    expect(remote.completeSignIn).toHaveBeenCalledTimes(1)
    gate.resolve(ok(status("signed-in")))
    expect(await first).toBe(true)
  })

  it("clears the pasted url when a poll sees the attempt end", async () => {
    const { controller } = controllerWith([
      ok(status("signing-in")),
      ok(status("signed-out", { lastError: "attempt-expired" })),
    ])
    await controller.start()
    controller.setCallbackUrl("http://127.0.0.1:1455/auth/callback?code=abc")
    await controller.refresh()
    expect(controller.getSnapshot().callbackUrl).toBe("")
  })

  it("clears the pasted url when a poll shows sign-in expired", async () => {
    const { controller, remote } = controllerWith([ok(status("signing-in"))])
    await controller.start()
    controller.setCallbackUrl("http://127.0.0.1:1455/auth/callback?code=abc")
    remote.status.mockResolvedValueOnce(
      ok(status("sign-in-expired", { lastError: "stored-sign-in-invalid" })),
    )
    await controller.refresh()
    expect(controller.getSnapshot().callbackUrl).toBe("")
  })

  it("keeps the pasted url when a poll fails in transport", async () => {
    const url = "http://127.0.0.1:1455/auth/callback?code=abc"
    const { controller, remote } = controllerWith([ok(status("signing-in"))])
    await controller.start()
    controller.setCallbackUrl(url)
    remote.status.mockRejectedValueOnce(new Error("offline"))
    await controller.refresh()
    expect(controller.getSnapshot().callbackUrl).toBe(url)
  })

  it("does not let a late poll overwrite a newer action result", async () => {
    const { controller, remote } = controllerWith([ok(status("signed-in"))])
    await controller.start()
    const pollGate = deferred<RemoteResult<SubscriptionStatus>>()
    const actionGate = deferred<RemoteResult<SubscriptionStatus>>()
    remote.status.mockReturnValueOnce(pollGate.promise)
    remote.startSignIn.mockReturnValueOnce(actionGate.promise)
    const polling = controller.refresh()
    const action = controller.startSignIn("saved")
    actionGate.resolve(ok(status("signing-in")))
    expect(await action).toBe(true)
    expect(controller.getSnapshot().status?.state).toBe("signing-in")
    pollGate.resolve(ok(status("signed-in")))
    await polling
    expect(controller.getSnapshot().status?.state).toBe("signing-in")
  })

  it("shows the completing state from a poll during an action", async () => {
    const { controller, remote } = controllerWith([ok(status("signing-in"))])
    await controller.start()
    const actionGate = deferred<RemoteResult<SubscriptionStatus>>()
    const pollGate = deferred<RemoteResult<SubscriptionStatus>>()
    remote.startSignIn.mockReturnValueOnce(actionGate.promise)
    remote.status.mockReturnValueOnce(pollGate.promise)
    const action = controller.startSignIn("new")
    const poll = controller.refresh()
    pollGate.resolve(ok(status("signing-in", { completing: true, pending: null })))
    await poll
    expect(controller.getSnapshot().status?.completing).toBe(true)
    actionGate.resolve(ok(status("signed-in")))
    await action
    expect(controller.getSnapshot().status?.state).toBe("signed-in")
  })

  it("lets cancel supersede an in-flight completion action", async () => {
    const { controller, remote } = controllerWith([ok(status("signing-in"))])
    await controller.start()
    const gate = deferred<RemoteResult<SubscriptionStatus>>()
    remote.completeSignIn.mockReturnValueOnce(gate.promise)
    const completion = controller.completeSignIn("http://127.0.0.1:1455/auth/callback?code=abc")
    expect(controller.getSnapshot().busy).toBe(true)
    expect(await controller.cancelSignIn()).toBe(true)
    expect(controller.getSnapshot().status?.state).toBe("signed-out")
    gate.resolve(ok(status("signed-in")))
    expect(await completion).toBe(false)
    expect(controller.getSnapshot().status?.state).toBe("signed-out")
  })

  it("ignores a poll that started during an action and returns after it", async () => {
    const { controller, remote } = controllerWith([ok(status("signing-in"))])
    await controller.start()
    const actionGate = deferred<RemoteResult<SubscriptionStatus>>()
    const pollGate = deferred<RemoteResult<SubscriptionStatus>>()
    remote.startSignIn.mockReturnValueOnce(actionGate.promise)
    remote.status.mockReturnValueOnce(pollGate.promise)
    const action = controller.startSignIn("new")
    const poll = controller.refresh()
    actionGate.resolve(ok(status("signed-in")))
    await action
    pollGate.resolve(ok(status("signing-in", { completing: true, pending: null })))
    await poll
    expect(controller.getSnapshot().status?.state).toBe("signed-in")
  })

  it("tracks the sign-out confirmation state", async () => {
    const { controller, remote } = controllerWith([ok(status("signed-in"))])
    await controller.start()
    controller.requestSignOut()
    expect(controller.getSnapshot().confirmingSignOut).toBe(true)
    controller.cancelSignOut()
    expect(controller.getSnapshot().confirmingSignOut).toBe(false)
    controller.requestSignOut()
    await controller.signOut()
    expect(remote.signOut).toHaveBeenCalled()
    expect(controller.getSnapshot().confirmingSignOut).toBe(false)
  })

  it("polls every two seconds only while signing in, including while completing", async () => {
    vi.useFakeTimers()
    const { controller, remote } = controllerWith([
      ok(status("signing-in", { completing: true })),
      ok(status("signed-in")),
    ])
    await controller.start()
    expect(remote.status).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(remote.status).toHaveBeenCalledTimes(2)
    expect(controller.getSnapshot().status?.state).toBe("signed-in")
    await vi.advanceTimersByTimeAsync(4000)
    expect(remote.status).toHaveBeenCalledTimes(2)
    controller.dispose()
  })

  it("does not poll when signed in", async () => {
    vi.useFakeTimers()
    const { controller, remote } = controllerWith([ok(status("signed-in"))])
    await controller.start()
    await vi.advanceTimersByTimeAsync(6000)
    expect(remote.status).toHaveBeenCalledTimes(1)
    controller.dispose()
  })

  it("stops polling when disposed", async () => {
    vi.useFakeTimers()
    const { controller, remote } = controllerWith([ok(status("signing-in"))])
    await controller.start()
    controller.dispose()
    await vi.advanceTimersByTimeAsync(6000)
    expect(remote.status).toHaveBeenCalledTimes(1)
  })

  it("marks the model refresh as running and notifies subscribers", async () => {
    const { controller, remote } = controllerWith([ok(status("signed-in"))])
    await controller.start()
    const listener = vi.fn()
    controller.subscribe(listener)
    const gate = deferred<RemoteResult<SubscriptionStatus>>()
    remote.refreshModels.mockReturnValueOnce(gate.promise)
    const refreshing = controller.refreshModels()
    expect(controller.getSnapshot().refreshing).toBe(true)
    gate.resolve(ok(status("signed-in")))
    await refreshing
    expect(controller.getSnapshot().refreshing).toBe(false)
    expect(listener).toHaveBeenCalled()
    controller.dispose()
  })
})
