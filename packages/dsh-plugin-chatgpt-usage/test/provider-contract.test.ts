import { describe, expect, expectTypeOf, it } from "vitest"
import {
  ACCOUNT_SERVICE as PROVIDER_SERVICE,
  type ChatGPTSubscriptionAccount as ProviderAccount,
} from "../../dsh-plugin-chatgpt-subscription/src/account/contract"
import { ACCOUNT_SERVICE as CONSUMER_SERVICE } from "../src/host/dependency"
import type { ChatGPTSubscriptionAccount as ConsumerAccount } from "../src/shared/contract"

describe("the consumer contract", () => {
  it("matches the chatgpt-subscription account contract", () => {
    expect(CONSUMER_SERVICE).toBe(PROVIDER_SERVICE)
    expectTypeOf<ConsumerAccount>().toEqualTypeOf<ProviderAccount>()
  })
})
