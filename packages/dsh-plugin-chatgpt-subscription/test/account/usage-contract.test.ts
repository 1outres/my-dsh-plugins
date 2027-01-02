import { describe, expect, expectTypeOf, it } from "vitest"
import { ACCOUNT_SERVICE as CONSUMER_SERVICE } from "../../../dsh-plugin-chatgpt-usage/src/host/dependency"
import type { ChatGPTSubscriptionAccount as ConsumerAccount } from "../../../dsh-plugin-chatgpt-usage/src/shared/contract"
import {
  ACCOUNT_SERVICE as PROVIDER_SERVICE,
  type ChatGPTSubscriptionAccount as ProviderAccount,
} from "../../src/account/contract"

describe("the provider account contract", () => {
  it("matches the chatgpt-usage consumer contract", () => {
    expect(PROVIDER_SERVICE).toBe(CONSUMER_SERVICE)
    expectTypeOf<ProviderAccount>().toEqualTypeOf<ConsumerAccount>()
  })
})
