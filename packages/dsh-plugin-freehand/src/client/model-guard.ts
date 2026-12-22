import {
  closeNotice,
  INITIAL_MEMORY,
  type Notice,
  type NoticeMemory,
  noticeOf,
  observe,
  type SessionFacts,
  switchRefused,
} from "../core/model-notice"
import type { ModelPolicy } from "../core/model-policy"
import type { PolicyState } from "./policy-reader"
import { createStore } from "./store"
import type { SnapshotSource } from "./types"

export type PresetSelection =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string }

export interface GuardSources {
  readonly facts: SnapshotSource<SessionFacts | null>
  readonly policy: SnapshotSource<PolicyState>
  readonly selectPreset: (preset: string) => Promise<PresetSelection>
  readonly report: (message: string) => void
}

export interface SessionGuard {
  readonly notice: SnapshotSource<Notice>
  connect(): () => void
  close(): void
}

const NO_NOTICE: Notice = { kind: "none" }

export function createSessionGuard(sources: GuardSources): SessionGuard {
  let memory: NoticeMemory = INITIAL_MEMORY
  let connections = 0
  const notice = createStore<Notice>(NO_NOTICE)

  const policyOf = (): ModelPolicy | null => {
    const state = sources.policy.getSnapshot()
    return state.status === "ready" ? state.policy : null
  }

  const publish = (): void => {
    const policy = policyOf()
    notice.set(policy === null ? NO_NOTICE : noticeOf(memory, policy))
  }

  const askSwitch = async (preset: string): Promise<void> => {
    const answer = await sources.selectPreset(preset)
    if (answer.ok) return
    sources.report(`freehand: could not switch the preset to ${preset}: ${answer.message}`)
    memory = switchRefused(memory)
    publish()
  }

  const update = (): void => {
    const facts = sources.facts.getSnapshot()
    const policy = policyOf()
    if (facts === null || policy === null) {
      publish()
      return
    }
    const result = observe(memory, facts, policy)
    memory = result.memory
    publish()
    if (result.effect.kind === "switch") void askSwitch(result.effect.to)
  }

  return {
    notice,
    connect: () => {
      connections += 1
      const stops = [sources.facts.subscribe(update), sources.policy.subscribe(update)]
      update()
      return () => {
        connections -= 1
        for (const stop of stops) stop()
      }
    },
    close: () => {
      memory = closeNotice(memory)
      if (connections > 0) publish()
    },
  }
}
