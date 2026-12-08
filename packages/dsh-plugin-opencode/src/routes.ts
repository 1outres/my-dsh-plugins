import { resolveRetryPolicy } from "@deepseek-ai/dsh-llm"
import type {
  PiAiAdapterOptions,
  PiAiRequestHeaderContext,
  ResolvedPiAiProviderProfile,
} from "@deepseek-ai/dsh-llm-pi-ai"
import type { Provider } from "@earendil-works/pi-ai"
import { opencodeProvider } from "@earendil-works/pi-ai/providers/opencode"
import { opencodeGoProvider } from "@earendil-works/pi-ai/providers/opencode-go"
import type { OpencodeLogin } from "./auth"
import { type LiveModel, mergeModels, parseLiveModels, withModels } from "./catalog"

/** One provider route this plugin serves. */
interface RouteSpec {
  /** Harness provider id, equal to pi-ai's provider id so its catalog models resolve. */
  readonly id: "opencode-go" | "opencode"
  readonly displayName: string
  /** Where opencode lists the models this route's login may call. */
  readonly modelsUrl: string
  readonly create: () => Provider
}

const GO: RouteSpec = {
  id: "opencode-go",
  displayName: "OpenCode Go",
  modelsUrl: "https://opencode.ai/inference/go/openai/v1/models",
  create: opencodeGoProvider,
}

const ZEN: RouteSpec = {
  id: "opencode",
  displayName: "OpenCode Zen",
  modelsUrl: "https://opencode.ai/inference/openai/v1/models",
  create: opencodeProvider,
}

/** pi-ai's own defaults for the fields a resolved profile must carry. */
const PROFILE_DEFAULTS = {
  streamIdleTimeoutMs: 300_000,
  maxRequestImageBytes: 20 * 1024 * 1024,
  maxRequestImages: 50,
  imageOffloadCountQuantum: 10,
  requestImagePixelBudget: 2048 * 2048,
  requestImageMaxBytes: 1024 * 1024,
}

const ORG_HEADER = "x-opencode-org-id"
const SESSION_HEADER = "x-opencode-session"
const FETCH_TIMEOUT_MS = 20_000

/** Where the routes read the login; {@link LoginSource} satisfies it. */
export interface LoginReader {
  get(): Promise<OpencodeLogin>
  peek(): OpencodeLogin | undefined
}

export type FetchModels = (url: string, login: OpencodeLogin) => Promise<unknown>

const fetchModels: FetchModels = async (url, login) => {
  const headers: Record<string, string> = { authorization: `Bearer ${login.token}` }
  if (login.orgId !== undefined) headers[ORG_HEADER] = login.orgId
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response.json()
}

export interface RouteSet {
  /** Harness provider ids, in registration order. */
  readonly ids: string[]
  /** The current profiles; a new map whenever the model list changes. */
  profiles(): ReadonlyMap<string, ResolvedPiAiProviderProfile>
  /** Re-read each route's model list from opencode.ai. */
  refresh(): Promise<void>
  /** Adds opencode's routing headers to one inference request. */
  headers(request: PiAiRequestHeaderContext, headers: Headers): Headers
  /** pi-ai auth injectables; the login is passed per request, so nothing is stored. */
  readonly auth: PiAiAdapterOptions["auth"]
}

function profileOf(
  spec: RouteSpec,
  live: readonly LiveModel[] | undefined,
): ResolvedPiAiProviderProfile {
  const base = spec.create()
  const piProvider = withModels(base, mergeModels(spec.id, base.getModels(), live))
  return {
    provider: spec.id,
    displayName: spec.displayName,
    ...PROFILE_DEFAULTS,
    retryPolicy: resolveRetryPolicy(undefined, `${spec.id}.retryPolicy`),
    piProvider,
    modelErrors: new Map(),
    configuredMaxTokens: new Map(),
  }
}

export function createRoutes(
  enabled: { go: boolean; zen: boolean },
  login: LoginReader,
  fetcher: FetchModels = fetchModels,
): RouteSet {
  const specs = [...(enabled.go ? [GO] : []), ...(enabled.zen ? [ZEN] : [])]
  const live = new Map<string, LiveModel[]>()
  const build = () => new Map(specs.map((spec) => [spec.id, profileOf(spec, live.get(spec.id))]))
  let current = build()

  return {
    ids: specs.map((spec) => spec.id),
    profiles: () => current,
    async refresh() {
      const account = await login.get()
      const failures: string[] = []
      let changed = false
      for (const spec of specs) {
        try {
          const models = parseLiveModels(await fetcher(spec.modelsUrl, account))
          if (models.length === 0) throw new Error(`${spec.modelsUrl} listed no models`)
          if (JSON.stringify(models) === JSON.stringify(live.get(spec.id))) continue
          live.set(spec.id, models)
          changed = true
        } catch (error) {
          failures.push(`${spec.displayName}: ${(error as Error).message}`)
        }
      }
      if (changed) current = build()
      if (failures.length > 0) throw new Error(failures.join("; "))
    },
    headers(request, headers) {
      const orgId = login.peek()?.orgId
      if (orgId !== undefined) headers.set(ORG_HEADER, orgId)
      if (request.sessionId !== undefined && !headers.has(SESSION_HEADER)) {
        headers.set(SESSION_HEADER, request.sessionId)
      }
      return headers
    },
    auth: {
      credentials: {
        read: async () => undefined,
        list: async () => [],
        modify: async () => undefined,
        delete: async () => {},
      },
      authContext: { env: async () => undefined, fileExists: async () => false },
    },
  }
}
