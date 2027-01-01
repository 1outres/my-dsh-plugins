import type { Context } from "@deepseek-ai/cordis"
import type { AttachmentStore } from "@deepseek-ai/dsh-attachment"
import type {} from "@deepseek-ai/dsh-credentials"
import {
  type LlmConfigurableProvider,
  LlmError,
  resolveImageAttachmentAccess,
} from "@deepseek-ai/dsh-llm"
import type {} from "@deepseek-ai/dsh-storage-domain"
import { AccountState } from "./account/state"
import { SubscriptionAdapter } from "./adapter/adapter"
import { modelSummary, resolvedModelInfo } from "./adapter/model-info"
import { PI_AUTH_CONTEXT, PI_CREDENTIAL_STORE } from "./adapter/pi-auth"
import { ProfileStore } from "./adapter/profile-store"
import { DISPLAY_NAME, PROVIDER_ID, REDIRECT_HOST, REDIRECT_PATH, REDIRECT_PORT } from "./contract"
import { TokenManager } from "./credentials/token-manager"
import { ModelCatalog } from "./models/catalog"
import { createModelsClient } from "./models/client"
import { SignInFlow } from "./oauth/flow"
import { createIdTokenVerifier } from "./oauth/id-token"
import { createJwksFetcher } from "./oauth/jwks"
import { startLoopback } from "./oauth/loopback"
import { createSecrets } from "./oauth/pkce"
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

interface HostServices {
  readonly storageDomain: {
    open(spec: typeof STATE_DOMAIN): Promise<StateDomain>
  }
}

export async function apply(ctx: Context): Promise<void> {
  const services = ctx as unknown as HostServices
  const domain = await services.storageDomain.open(STATE_DOMAIN)
  let disposeFlow: (() => Promise<void>) | undefined
  ctx.effect(
    () => async () => {
      try {
        if (disposeFlow !== undefined) await disposeFlow()
      } finally {
        await domain.close()
      }
    },
    "chatgpt-subscription: sign-in listener and state domain",
  )
  const domainTable = domain.table("state")
  const table: StateTable = {
    get: (key) => domainTable.get(key),
    put: (key, value) => domainTable.put(key, value),
    delete: (key) => domainTable.delete(key),
  }
  const store = createAccountStore(table)
  const credentials = ctx.credentials
  const now = () => Date.now()
  const fetchImpl = (input: string, init: RequestInit) => globalThis.fetch(input, init)
  const tokenClient = createTokenClient({ fetch: fetchImpl, now })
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
    },
    clearCatalog: () => catalog.clear(),
    now,
    refresh: (input) =>
      tokenClient.refresh(
        { refreshToken: input.refreshToken, clientId: input.clientId },
        input.signal,
      ),
  })
  const tokenManager = new TokenManager(account)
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
  const profiles = new ProfileStore(catalog.current(), () => {
    ctx.emit("llm/models-updated", PROVIDER_ID)
  })
  profileStore = profiles
  const adapter = new SubscriptionAdapter(
    {
      listModels: async () => {
        await catalog.refreshIfStale()
        const snapshot = catalog.current()
        return snapshot === undefined ? [] : snapshot.models.map(modelSummary)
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
}
