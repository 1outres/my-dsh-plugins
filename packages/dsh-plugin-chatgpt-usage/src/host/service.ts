import type { Context } from "@deepseek-ai/cordis"
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol"
import { SERVICE_NAME, type UsageStatus, type UsageStreamState } from "../shared/contract"
import type { UsageEngine } from "./usage/engine"
import { usageStatusStream } from "./usage/stream"

const ENGINE = Symbol("chatgptUsageEngine")

export class ChatGPTUsageService extends TypertRemoteService {
  [ENGINE]: UsageEngine

  constructor(ctx: Context, engine: UsageEngine) {
    super(ctx, SERVICE_NAME)
    this[ENGINE] = engine
  }

  @Remote({ mode: "stream" })
  async *snapshots(signal?: AbortSignal): AsyncIterable<UsageStreamState> {
    yield* usageStatusStream(this[ENGINE], signal)
  }

  @Remote
  refresh(): Promise<UsageStatus | null> {
    return this[ENGINE].refresh()
  }

  @Remote
  openPopover(): Promise<UsageStatus | null> {
    return this[ENGINE].openPopover()
  }

  @Remote
  startLogin(): Promise<UsageStatus | null> {
    return this[ENGINE].startLogin()
  }

  @Remote
  cancelLogin(): Promise<UsageStatus | null> {
    return this[ENGINE].cancelLogin()
  }

  @Remote
  logout(): Promise<UsageStatus | null> {
    return this[ENGINE].logout()
  }
}
