import type { Context } from "@deepseek-ai/cordis"
import type { AttachmentStore } from "@deepseek-ai/dsh-attachment"
import type {} from "@deepseek-ai/dsh-credentials"
import {
  type LlmConfigurableProvider,
  LlmError,
  resolveImageAttachmentAccess,
} from "@deepseek-ai/dsh-llm"
import type {} from "@deepseek-ai/dsh-storage-domain"
import { ChatGPTSubscriptionAccountService } from "./account/service"
import { AccountState } from "./account/state"
import { SubscriptionAdapter } from "./adapter/adapter"
import { modelSummary, resolvedModelInfo } from "./adapter/model-info"
import { PI_AUTH_CONTEXT, PI_CREDENTIAL_STORE } from "./adapter/pi-auth"
import { ProfileStore } from "./adapter/profile-store"
import { DISPLAY_NAME, PROVIDER_ID, REDIRECT_HOST, REDIRECT_PATH, REDIRECT_PORT } from "./contract"
import { TokenManager } from "./credentials/token-manager"
import { FAST_MODE_DOMAIN } from "./fast-mode/domain"
import { ChatGPTSubscriptionFastModeService } from "./fast-mode/service"
import { createFastModeStore } from "./fast-mode/store"
import { ModelCatalog } from "./models/catalog"
import { createModelsClient } from "./models/client"
import { SignInFlow } from "./oauth/flow"
import { createIdTokenVerifier } from "./oauth/id-token"
import { createJwksFetcher } from "./oauth/jwks"
import { startLoopback } from "./oauth/loopback"
import { createSecrets } from "./oauth/pkce"
import { createRevocationClient } from "./oauth/revocation"
import { createTokenClient } from "./oauth/token"
import { ChatGPTSubscriptionService } from "./remote/service"
import { createAccountStore, STATE_DOMAIN, type StateRecord, type StateTable } from "./store/domain"

export const name = PROVIDER_ID
export const inject = ["llm", "credentials", "storageDomain"]

interface LoadedFiber {
  entry?: { options?: { id?: unknown } }
}

function settingsNamespace(ctx: Context): string {
  const id = (ctx.fiber as LoadedFiber).entry?.options?.id
  if (typeof id !== "string" || id === "") {
    throw new Error(
      `${PROVIDER_ID}: the loader gave this plugin no entry id, so its settings row cannot be found`,
    )
  }
  return id
}

interface ToolPathMapper {
  processPathFromHostPath(hostPath: string): string | undefined
}

interface StateDomain {
  table(name: "state"): {
    get(key: string): StateRecord | undefined
    put(key: string, value: StateRecord): Promise<void>
    delete(key: string): Promise<boolean>
  }
  close(): Promise<void>
}

interface FastModeDomain {
  table(name: "fast_mode"): {
    get(key: string): { enabled: boolean } | undefined
    put(key: string, value: { enabled: boolean }): Promise<void>
    delete(key: string): Promise<boolean>
  }
  close(): Promise<void>
}

interface HostServices {
  readonly storageDomain: {
    open(spec: typeof STATE_DOMAIN): Promise<StateDomain>
    open(spec: typeof FAST_MODE_DOMAIN): Promise<FastModeDomain>
  }
}

export async function apply(ctx: Context): Promise<void> {
  const services = ctx as unknown as HostServices
  const domain = await services.storageDomain.open(STATE_DOMAIN)
  let fastModeDomain: FastModeDomain
  try {
    fastModeDomain = await services.storageDomain.open(FAST_MODE_DOMAIN)
  } catch (error) {
    await domain.close()
    throw error
  }
  let disposeFlow: (() => Promise<void>) | undefined
  ctx.effect(
    () => async () => {
      try {
        if (disposeFlow !== undefined) await disposeFlow()
      } finally {
        try {
          await fastModeDomain.close()
        } finally {
          await domain.close()
        }
      }
    },
    "chatgpt-subscription: sign-in listener and state domains",
  )
  const domainTable = domain.table("state")
  const table: StateTable = {
    get: (key) => domainTable.get(key),
    put: (key, value) => domainTable.put(key, value),
    delete: (key) => domainTable.delete(key),
  }
  const store = createAccountStore(table)
  const fastModeTable = fastModeDomain.table("fast_mode")
  const fastModeStore = createFastModeStore({
    get: (key) => fastModeTable.get(key),
    put: (key, value) => fastModeTable.put(key, value),
    delete: async (key) => {
      await fastModeTable.delete(key)
    },
  })
  const credentials = ctx.credentials
  const now = () => Date.now()
  const fetchImpl = (input: string, init: RequestInit) => globalThis.fetch(input, init)
  const tokenClient = createTokenClient({ fetch: fetchImpl, now })
  const revocationClient = createRevocationClient({ fetch: fetchImpl, now })
  const modelsClient = createModelsClient(fetchImpl)
  const idTokens = createIdTokenVerifier({
    fetchJwks: createJwksFetcher({ fetch: fetchImpl }),
    now,
  })
  let catalog: ModelCatalog
  const account = new AccountState({
    credentials,
    store: {
      saveRegistration: (registration) => store.saveRegistration(registration),
      setExpired: (expired) => store.setExpired(expired),
      setRevocationUnconfirmed: (unconfirmed) => store.setRevocationUnconfirmed(unconfirmed),
    },
    clearCatalog: () => catalog.clear(),
    onChange: () => {
      void accountService.accountChanged()
    },
    now,
    refresh: (input) =>
      tokenClient.refresh(
        { refreshToken: input.refreshToken, clientId: input.clientId },
        input.signal,
      ),
    revoke: (input, options) => revocationClient.revoke(input, options),
  })
  const tokenManager = new TokenManager(account)
  const accountService = new ChatGPTSubscriptionAccountService(ctx, {
    email: async () => {
      const grant = await account.grant()
      if (grant.kind === "valid") return grant.grant.email
      try {
        return (await store.registration())?.email ?? null
      } catch {
        return null
      }
    },
  })
  const flow = new SignInFlow({
    now,
    epoch: () => account.epoch(),
    signal: () => account.signal(),
    beginSignIn: () => account.beginSignIn(),
    cancelSignIn: () => account.cancelSignIn(),
    stop: () => account.stop(),
    signOutGeneration: () => account.signOutGeneration(),
    hostId: () => store.hostId(),
    registration: () => store.registration(),
    grant: () => account.grant(),
    completeSignIn: (input) => account.completeSignIn(input),
    exchangeCode: (input, signal) => tokenClient.exchangeCode(input, signal),
    verifyIdToken: (token, expected, signal) => idTokens.verify(token, expected, signal),
    listen: (onCallback) =>
      startLoopback({
        host: REDIRECT_HOST,
        port: REDIRECT_PORT,
        path: REDIRECT_PATH,
        onCallback,
      }),
    generateSecrets: createSecrets,
    onSignedIn: () => catalog.refresh(true),
  })
  disposeFlow = () => flow.dispose()
  let profileStore: ProfileStore | undefined
  catalog = new ModelCatalog({
    now,
    epoch: () => account.epoch(),
    signal: () => account.signal(),
    load: () => store.catalog(),
    save: (snapshot) => store.saveCatalog(snapshot),
    clear: () => store.clearCatalog(),
    fetchModels: (accessToken, signal) => modelsClient.fetch(accessToken, signal),
    accessToken: () => tokenManager.accessToken(),
    onChange: () => {
      profileStore?.update(catalog.current())
    },
  })
  await catalog.start()
  const profiles = new ProfileStore(
    catalog.current(),
    () => {
      ctx.emit("llm/models-updated", PROVIDER_ID)
    },
    (sessionId) => fastModeStore.enabled(sessionId),
  )
  profileStore = profiles
  const adapter = new SubscriptionAdapter(
    {
      listModels: async () => {
        const snapshot = catalog.current()
        if (snapshot === undefined) {
          await catalog.refreshIfStale()
          return catalog.current()?.models.map(modelSummary) ?? []
        }
        void catalog.refreshIfStale().catch(() => {})
        return snapshot.models.map(modelSummary)
      },
      resolveModel: (_provider, modelId) => {
        const model = catalog.current()?.models.find((entry) => entry.id === modelId)
        if (model === undefined) {
          throw new LlmError(`ChatGPT Subscription has no model "${modelId}"`, "UNKNOWN_MODEL")
        }
        return resolvedModelInfo(model)
      },
      credentialState: async () => {
        const grant = await account.grant()
        if (grant.kind === "valid") return "valid"
        if (grant.kind === "invalid") return "invalid"
        return grant.kind === "unavailable" ? "unavailable" : "missing"
      },
      onAnswerEnded: () => accountService.answerEnded(),
    },
    {
      profiles: () => profiles.profiles(),
      resolveApiKey: async () => tokenManager.accessToken(),
      auth: { credentials: PI_CREDENTIAL_STORE, authContext: PI_AUTH_CONTEXT },
      resolveAttachments: () => ctx.get("attachments") as AttachmentStore | undefined,
      resolveImageAccess: (attachments, ref) =>
        resolveImageAttachmentAccess(
          attachments,
          (hostPath) =>
            (ctx.get("fs") as ToolPathMapper | undefined)?.processPathFromHostPath(hostPath),
          ref,
        ),
      onReplayDegrade: ({ provider, model, reason }) => {
        ctx.logger.warn(
          `chatgpt-subscription: unusable replay state for ${provider}/${model}; sending provider-neutral content (${reason})`,
        )
      },
    },
  )
  const entry: LlmConfigurableProvider = {
    provider: PROVIDER_ID,
    displayName: DISPLAY_NAME,
    settingsNs: settingsNamespace(ctx),
    settingsPath: [],
  }
  ctx.llm.registerConfigurableProviders([entry])
  ctx.llm.registerAdapter([PROVIDER_ID], adapter)
  new ChatGPTSubscriptionService(ctx, { store, account, flow, catalog })
  new ChatGPTSubscriptionFastModeService(ctx, {
    store: fastModeStore,
    supports: async (model) =>
      catalog
        .current()
        ?.models.some((entry) => entry.id === model && entry.supportsFastMode === true) === true,
  })
}
