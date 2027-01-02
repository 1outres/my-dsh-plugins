import type { Context } from "@deepseek-ai/cordis"
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol"
import { type FastModeApiDeps, fastModeStatus, saveFastMode } from "./api"
import { FAST_MODE_SERVICE, type FastModeRemoteApi, type FastModeStatus } from "./contract"

const DEPS = Symbol("chatgptSubscriptionFastModeDeps")

export type FastModeServiceDeps = FastModeApiDeps

export class ChatGPTSubscriptionFastModeService
  extends TypertRemoteService
  implements FastModeRemoteApi
{
  [DEPS]: FastModeApiDeps

  constructor(ctx: Context, deps: FastModeServiceDeps) {
    super(ctx, FAST_MODE_SERVICE)
    this[DEPS] = deps
  }

  @Remote
  status(sessionId: string, model: string): Promise<FastModeStatus> {
    return fastModeStatus(this[DEPS], sessionId, model)
  }

  @Remote
  setEnabled(sessionId: string, enabled: boolean): Promise<boolean> {
    return saveFastMode(this[DEPS], sessionId, enabled)
  }
}
