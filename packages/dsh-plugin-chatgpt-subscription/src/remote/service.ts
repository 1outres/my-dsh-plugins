import type { Context } from "@deepseek-ai/cordis"
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol"
import {
  type ChatGPTSubscriptionRemoteApi,
  SERVICE_NAME,
  type SignInAccount,
  type SubscriptionStatus,
} from "../contract"
import {
  cancelSubscriptionSignIn,
  completeSubscriptionSignIn,
  refreshSubscriptionModels,
  type SubscriptionServiceDeps,
  signOutSubscription,
  startSubscriptionSignIn,
  subscriptionStatus,
} from "../service/api"

const DEPS = Symbol("chatgptSubscriptionDeps")

export class ChatGPTSubscriptionService
  extends TypertRemoteService
  implements ChatGPTSubscriptionRemoteApi
{
  [DEPS]: SubscriptionServiceDeps

  constructor(ctx: Context, deps: SubscriptionServiceDeps) {
    super(ctx, SERVICE_NAME)
    this[DEPS] = deps
  }

  @Remote
  status(): Promise<SubscriptionStatus> {
    return subscriptionStatus(this[DEPS])
  }

  @Remote
  startSignIn(account: SignInAccount): Promise<SubscriptionStatus> {
    return startSubscriptionSignIn(this[DEPS], account)
  }

  @Remote
  completeSignIn(callbackUrl: string): Promise<SubscriptionStatus> {
    return completeSubscriptionSignIn(this[DEPS], callbackUrl)
  }

  @Remote
  cancelSignIn(): Promise<SubscriptionStatus> {
    return cancelSubscriptionSignIn(this[DEPS])
  }

  @Remote
  signOut(): Promise<SubscriptionStatus> {
    return signOutSubscription(this[DEPS])
  }

  @Remote
  refreshModels(): Promise<SubscriptionStatus> {
    return refreshSubscriptionModels(this[DEPS])
  }
}
