import { Context } from "@deepseek-ai/cordis"
import { describe, expect, it, vi } from "vitest"
import { ACCOUNT_SERVICE } from "../../src/account/contract"
import { ChatGPTSubscriptionAccountService } from "../../src/account/service"

describe("ChatGPTSubscriptionAccountService", () => {
  it("provides the account service under its fixed name", async () => {
    const ctx = new Context()
    const service = new ChatGPTSubscriptionAccountService(ctx, {
      email: async () => "user@example.com",
    })
    try {
      expect(service.name).toBe(ACCOUNT_SERVICE)
      expect(ctx.get("chatgptSubscriptionAccount")).toBeDefined()
      await expect(service.currentEmail()).resolves.toBe("user@example.com")
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it("tells subscribers the new email after an account change", async () => {
    const ctx = new Context()
    let email: string | null = "old@example.com"
    const service = new ChatGPTSubscriptionAccountService(ctx, {
      email: async () => email,
    })
    try {
      const seen = vi.fn()
      const off = service.subscribe(seen)
      email = "new@example.com"
      await service.accountChanged()
      expect(seen).toHaveBeenCalledWith("new@example.com")
      off()
      email = null
      await service.accountChanged()
      expect(seen).toHaveBeenCalledTimes(1)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it("keeps only the latest email when changes overlap", async () => {
    const ctx = new Context()
    let email: string | null = "first@example.com"
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const service = new ChatGPTSubscriptionAccountService(ctx, {
      email: async () => {
        if (email === "first@example.com") await gate
        return email
      },
    })
    try {
      const seen = vi.fn()
      service.subscribe(seen)
      const first = service.accountChanged()
      email = "second@example.com"
      await service.accountChanged()
      release?.()
      await first
      expect(seen).toHaveBeenCalledTimes(1)
      expect(seen).toHaveBeenCalledWith("second@example.com")
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it("announces that an answer ended to every subscriber", async () => {
    const ctx = new Context()
    const service = new ChatGPTSubscriptionAccountService(ctx, {
      email: async () => null,
    })
    try {
      const first = vi.fn()
      const second = vi.fn()
      const off = service.onAnswerEnded(first)
      service.onAnswerEnded(second)
      service.answerEnded()
      expect(first).toHaveBeenCalledTimes(1)
      expect(second).toHaveBeenCalledTimes(1)
      off()
      service.answerEnded()
      expect(first).toHaveBeenCalledTimes(1)
      expect(second).toHaveBeenCalledTimes(2)
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
