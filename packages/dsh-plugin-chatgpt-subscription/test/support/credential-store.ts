import type { CredentialKey, CredentialRecord } from "@deepseek-ai/dsh-credentials"
import { vi } from "vitest"

export interface QueuedCredentialStore {
  readonly records: Map<string, CredentialRecord>
  readonly readRecord: ReturnType<typeof vi.fn>
  readonly modifyRecord: ReturnType<typeof vi.fn>
  readonly deleteRecord: ReturnType<typeof vi.fn>
  readonly listRecords: ReturnType<typeof vi.fn>
  setBeforeRead(hook: (() => Promise<void>) | undefined): void
  setBeforeModify(hook: (() => Promise<void>) | undefined): void
  setBeforeWrite(hook: (() => Promise<void>) | undefined): void
  setBeforeDelete(hook: (() => Promise<void>) | undefined): void
}

export function createQueuedCredentialStore(
  initial: Readonly<Record<string, CredentialRecord>> = {},
): QueuedCredentialStore {
  const records = new Map<string, CredentialRecord>(Object.entries(initial))
  let chain: Promise<void> = Promise.resolve()
  let beforeRead: (() => Promise<void>) | undefined
  let beforeModify: (() => Promise<void>) | undefined
  let beforeWrite: (() => Promise<void>) | undefined
  let beforeDelete: (() => Promise<void>) | undefined
  const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
    const run = chain.then(job, job)
    chain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }
  return {
    records,
    readRecord: vi.fn(async (key: string) => {
      if (beforeRead !== undefined) await beforeRead()
      return records.get(key)
    }),
    modifyRecord: vi.fn(
      async (
        key: string,
        mutate: (current: CredentialRecord | undefined) => Promise<CredentialRecord | undefined>,
      ) =>
        enqueue(async () => {
          if (beforeModify !== undefined) await beforeModify()
          const current = records.get(key)
          const next = await mutate(current)
          if (beforeWrite !== undefined) await beforeWrite()
          if (next !== undefined) records.set(key, next)
          return next ?? current
        }),
    ),
    deleteRecord: vi.fn(async (key: string) =>
      enqueue(async () => {
        if (beforeDelete !== undefined) await beforeDelete()
        records.delete(key)
      }),
    ),
    listRecords: vi.fn(async () => []),
    setBeforeRead(hook) {
      beforeRead = hook
    },
    setBeforeModify(hook) {
      beforeModify = hook
    },
    setBeforeWrite(hook) {
      beforeWrite = hook
    },
    setBeforeDelete(hook) {
      beforeDelete = hook
    },
  }
}

export function grantRecord(payload: unknown): CredentialRecord {
  return { kind: "grant", payload }
}

export function recordOf(store: QueuedCredentialStore, key: CredentialKey) {
  return store.records.get(key)
}
