import { type Context, Service } from "@deepseek-ai/cordis"
import { ACCOUNT_SERVICE, type ChatGPTSubscriptionAccount } from "./contract"

export interface ChatGPTSubscriptionAccountDeps {
  email(): Promise<string | null>
}

export class ChatGPTSubscriptionAccountService
  extends Service
  implements ChatGPTSubscriptionAccount
{
  private readonly deps: ChatGPTSubscriptionAccountDeps
  private readonly emailListeners = new Set<(email: string | null) => void>()
  private readonly answerListeners = new Set<() => void>()
  private version = 0

  constructor(ctx: Context, deps: ChatGPTSubscriptionAccountDeps) {
    super(ctx, ACCOUNT_SERVICE)
    this.deps = deps
  }

  currentEmail(): Promise<string | null> {
    return this.deps.email()
  }

  subscribe(listener: (email: string | null) => void): () => void {
    this.emailListeners.add(listener)
    return () => {
      this.emailListeners.delete(listener)
    }
  }

  onAnswerEnded(listener: () => void): () => void {
    this.answerListeners.add(listener)
    return () => {
      this.answerListeners.delete(listener)
    }
  }

  async accountChanged(): Promise<void> {
    const version = ++this.version
    let email: string | null
    try {
      email = await this.deps.email()
    } catch {
      email = null
    }
    if (version !== this.version) return
    for (const listener of [...this.emailListeners]) listener(email)
  }

  answerEnded(): void {
    for (const listener of [...this.answerListeners]) listener()
  }
}
