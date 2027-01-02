import { PACKAGE_NAME, SERVICE_NAME, type UsageStatus } from "../shared/contract"
import { createUsageStore } from "./store"
import type {
  ClientContext,
  RemoteUsageResult,
  UsageActionResult,
  UsageBridge,
  UsageRemote,
  UsageStreamHandle,
} from "./types"

const BASE_DELAY_MS = 1000
const MAX_DELAY_MS = 30_000

const codec = {
  mode: "strict" as const,
  typeSymbol: `${PACKAGE_NAME}/json`,
  create: () => ({ parse: (value: unknown) => value }),
}

const contribution = {
  package: PACKAGE_NAME,
  descriptors: [
    {
      id: `${PACKAGE_NAME}#snapshots`,
      service: SERVICE_NAME,
      namespace: SERVICE_NAME,
      method: "snapshots",
      mode: "stream",
      invocation: { kind: "direct" },
      parameters: [],
      cancellation: { parameter: "signal" },
      result: codec,
    },
    ...(["refresh", "openPopover", "startLogin", "cancelLogin", "logout"] as const).map(
      (method) => ({
        id: `${PACKAGE_NAME}#${method}`,
        service: SERVICE_NAME,
        namespace: SERVICE_NAME,
        method,
        invocation: { kind: "direct" },
        parameters: [],
        result: codec,
      }),
    ),
  ],
}

function usageRemote(ctx: ClientContext): UsageRemote {
  const remote = ctx.get(`remote:${SERVICE_NAME}`)
  if (remote === undefined) throw new Error("The chatgptUsage namespace is not mounted")
  return remote as UsageRemote
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function createUsageBridge(
  ctx: ClientContext,
  options: { baseDelayMs?: number; maxDelayMs?: number } = {},
): UsageBridge {
  const store = createUsageStore()
  const baseDelayMs = options.baseDelayMs ?? BASE_DELAY_MS
  const maxDelayMs = options.maxDelayMs ?? MAX_DELAY_MS
  let backoffMs = baseDelayMs
  let disposed = false
  let handle: UsageStreamHandle | undefined
  let mounting: Promise<boolean> | undefined

  const ensureMounted = (): Promise<boolean> => {
    mounting ??= ctx.remote.$mount(contribution).then(
      () => true,
      () => false,
    )
    return mounting
  }

  const pump = async (): Promise<void> => {
    if (!(await ensureMounted())) return
    if (disposed) return
    while (!disposed) {
      let delivered = false
      try {
        handle = usageRemote(ctx).snapshots()
        for await (const item of handle) {
          if (disposed) break
          delivered = true
          backoffMs = baseDelayMs
          store.receive(item)
        }
      } catch {
        if (disposed) return
      } finally {
        handle = undefined
      }
      if (disposed) return
      store.reset()
      await delay(backoffMs)
      backoffMs = delivered ? baseDelayMs : Math.min(backoffMs * 2, maxDelayMs)
    }
  }
  void pump()

  const call = async (
    run: (remote: UsageRemote) => Promise<RemoteUsageResult<UsageStatus | null>>,
  ): Promise<UsageActionResult> => {
    if (!(await ensureMounted())) return { ok: false, message: "The Host is not available." }
    try {
      const result = await run(usageRemote(ctx))
      if (!result.ok) return { ok: false, message: result.error?.message ?? "" }
      store.receiveStatus(result.value)
      return { ok: true, status: result.value }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  }

  return {
    store,
    refresh: () => call((remote) => remote.refresh()),
    openPopover: () => call((remote) => remote.openPopover()),
    startLogin: () => call((remote) => remote.startLogin()),
    cancelLogin: () => call((remote) => remote.cancelLogin()),
    logout: () => call((remote) => remote.logout()),
    dispose() {
      disposed = true
      handle?.dispose()
      handle = undefined
      store.reset()
    },
  }
}
