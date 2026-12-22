import type { Context } from "@deepseek-ai/cordis"
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol"
import { MODEL_POLICY_SERVICE, type ModelPolicy } from "../core/model-policy"

const POLICY = Symbol("freehandModelPolicy")

export class FreehandModelPolicyRemote extends TypertRemoteService {
  [POLICY]: ModelPolicy

  constructor(ctx: Context, policy: ModelPolicy) {
    super(ctx, MODEL_POLICY_SERVICE)
    this[POLICY] = policy
  }

  @Remote
  async read(): Promise<ModelPolicy> {
    return this[POLICY]
  }
}
