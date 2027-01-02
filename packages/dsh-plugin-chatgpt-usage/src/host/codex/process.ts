import type { Timers } from "../timers"
import { CodexError } from "./errors"
import type { CodexProcessHandle, CodexProcessRuntime } from "./runtime"

export const PROCESS_GRACE_MS = 2_000
export const TERMINATE_WAIT_MS = 3_000

const NOT_FOUND_ERROR = "SubprocessExecutableNotFoundError"
const stopping = new WeakMap<CodexProcessHandle, Promise<void>>()

export async function resolveCodexExecutable(
  runtime: CodexProcessRuntime,
  command: string,
): Promise<string> {
  try {
    return await runtime.resolveExecutable(command)
  } catch (error) {
    if (error instanceof Error && error.name === NOT_FOUND_ERROR) {
      throw new CodexError("codex-not-found", "The Codex CLI was not found", { cause: error })
    }
    throw new CodexError("process-failed", "The Codex CLI could not be resolved", { cause: error })
  }
}

function waitForDone(done: Promise<unknown>, limitMs: number, timers: Timers): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false
    const stop = timers.after(limitMs, () => {
      if (settled) return
      settled = true
      resolve(false)
    })
    const finish = (): void => {
      if (settled) return
      settled = true
      stop()
      resolve(true)
    }
    done.then(finish, finish)
  })
}

export function stopCodexProcess(
  handle: CodexProcessHandle,
  timers: Timers,
  graceMs = PROCESS_GRACE_MS,
): Promise<void> {
  const existing = stopping.get(handle)
  if (existing !== undefined) return existing
  const stoppingPromise = (async () => {
    try {
      handle.stdin?.end()
    } catch {}
    const exited = await waitForDone(handle.done, graceMs, timers)
    if (!exited) {
      handle.terminate()
      await waitForDone(handle.done, TERMINATE_WAIT_MS, timers)
    }
    try {
      handle.stdin?.destroy()
      handle.stdout?.destroy()
    } catch {}
  })()
  stopping.set(handle, stoppingPromise)
  return stoppingPromise
}
