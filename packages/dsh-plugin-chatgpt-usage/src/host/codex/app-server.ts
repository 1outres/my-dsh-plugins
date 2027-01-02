import { z } from "zod"
import packageJson from "../../../package.json"
import { CodexError } from "./errors"
import type { JsonRpcConnection } from "./jsonrpc"

const initializeResultSchema = z.object({
  userAgent: z.string(),
  codexHome: z.string(),
  platformFamily: z.string(),
  platformOs: z.string(),
})

const accountSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("apiKey") }),
  z.object({
    type: z.literal("chatgpt"),
    email: z.string().nullable(),
    planType: z.string(),
    workspaceName: z.string().nullable(),
  }),
  z.object({
    type: z.literal("amazonBedrock"),
    usesCodexManagedCredentials: z.boolean(),
  }),
  z.object({ type: z.literal("gcp") }),
])

const accountReadResultSchema = z.object({
  account: accountSchema.nullable(),
  userId: z.string().nullable(),
  requiresOpenaiAuth: z.boolean(),
})

const rateLimitWindowSchema = z.object({
  usedPercent: z.number(),
  windowDurationMins: z.number().nullable(),
  resetsAt: z.number().nullable(),
})

const creditsSchema = z.object({
  hasCredits: z.boolean(),
  unlimited: z.boolean(),
  balance: z.string().nullable(),
})

const rateLimitSnapshotSchema = z.object({
  primary: rateLimitWindowSchema.nullable(),
  secondary: rateLimitWindowSchema.nullable(),
  credits: creditsSchema.nullable(),
  planType: z.string().nullable(),
})

const rateLimitsReadResultSchema = z.object({
  rateLimits: rateLimitSnapshotSchema,
})

const loginStartResultSchema = z.object({
  type: z.literal("chatgptDeviceCode"),
  loginId: z.string().min(1),
  verificationUrl: z.string(),
  userCode: z.string().min(1),
})

const cancelLoginResultSchema = z.object({
  status: z.enum(["canceled", "notFound"]),
})

const logoutResultSchema = z.object({})

const loginCompletedSchema = z.object({
  loginId: z.string().nullable(),
  success: z.boolean(),
  error: z.string().nullable(),
})

export type CodexRateLimitWindow = z.infer<typeof rateLimitWindowSchema>
export type CodexCredits = z.infer<typeof creditsSchema>
export type CodexRateLimits = z.infer<typeof rateLimitSnapshotSchema>
export type CodexDeviceLogin = z.infer<typeof loginStartResultSchema>

export interface CodexAccountInfo {
  email: string | null
  planType: string | null
}

export interface CodexLoginCompletion {
  success: boolean
  error: string | null
}

interface LoginEvent extends CodexLoginCompletion {
  loginId: string | null
}

export class CodexAppServer {
  readonly #connection: JsonRpcConnection
  readonly #loginEvents: LoginEvent[] = []
  #loginWaiter:
    | {
        loginId: string
        resolve: (completion: CodexLoginCompletion) => void
        reject: (error: unknown) => void
      }
    | undefined
  #loginProtocolError: CodexError | undefined

  constructor(connection: JsonRpcConnection) {
    this.#connection = connection
    connection.onNotification((method, params) => this.#onNotification(method, params))
    connection.onClose(() => this.#onClose())
  }

  async initialize(): Promise<void> {
    await this.#connection.request(
      "initialize",
      {
        clientInfo: {
          name: "deepseek-harness",
          title: "DeepSeek Harness",
          version: packageJson.version,
        },
        capabilities: null,
      },
      initializeResultSchema,
    )
    await this.#connection.notify("initialized")
  }

  async readAccount(): Promise<CodexAccountInfo | null> {
    const result = await this.#connection.request(
      "account/read",
      { refreshToken: false },
      accountReadResultSchema,
    )
    if (result.account?.type !== "chatgpt") return null
    return { email: result.account.email, planType: result.account.planType }
  }

  readRateLimits(): Promise<CodexRateLimits> {
    return this.#connection
      .request(
        "account/rateLimits/read",
        { excludeResetCreditDetails: true },
        rateLimitsReadResultSchema,
      )
      .then((result) => result.rateLimits)
  }

  startDeviceLogin(): Promise<CodexDeviceLogin> {
    return this.#connection.request(
      "account/login/start",
      { type: "chatgptDeviceCode" },
      loginStartResultSchema,
    )
  }

  async cancelLogin(loginId: string): Promise<void> {
    await this.#connection.request("account/login/cancel", { loginId }, cancelLoginResultSchema)
  }

  async logout(): Promise<void> {
    await this.#connection.request("account/logout", undefined, logoutResultSchema)
  }

  waitForLoginCompleted(loginId: string): Promise<CodexLoginCompletion> {
    if (this.#loginProtocolError !== undefined) return Promise.reject(this.#loginProtocolError)
    const index = this.#loginEvents.findIndex(
      (event) => event.loginId === null || event.loginId === loginId,
    )
    if (index >= 0) {
      const [event] = this.#loginEvents.splice(index, 1)
      if (event !== undefined)
        return Promise.resolve({ success: event.success, error: event.error })
    }
    if (this.#connection.closed) {
      return Promise.reject(new CodexError("process-exited", "Codex process exited during login"))
    }
    return new Promise<CodexLoginCompletion>((resolve, reject) => {
      this.#loginWaiter = { loginId, resolve, reject }
    })
  }

  #onNotification(method: string, params: unknown): void {
    if (method !== "account/login/completed") return
    const parsed = loginCompletedSchema.safeParse(params)
    if (!parsed.success) {
      const error = new CodexError("protocol-error", "Invalid Codex login notification")
      this.#loginProtocolError = error
      const waiter = this.#loginWaiter
      this.#loginWaiter = undefined
      waiter?.reject(error)
      return
    }
    const event: LoginEvent = {
      loginId: parsed.data.loginId,
      success: parsed.data.success,
      error: parsed.data.error,
    }
    const waiter = this.#loginWaiter
    if (waiter !== undefined && (event.loginId === null || event.loginId === waiter.loginId)) {
      this.#loginWaiter = undefined
      waiter.resolve({ success: event.success, error: event.error })
      return
    }
    this.#loginEvents.push(event)
  }

  #onClose(): void {
    const waiter = this.#loginWaiter
    this.#loginWaiter = undefined
    waiter?.reject(new CodexError("process-exited", "Codex process exited during login"))
  }
}
