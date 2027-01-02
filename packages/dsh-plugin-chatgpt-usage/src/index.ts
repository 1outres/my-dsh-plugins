import type { Context } from "@deepseek-ai/cordis"
import type {} from "@deepseek-ai/dsh-subprocess"
import { Config, type ParsedConfig, readSettings } from "./config"
import { createDshCodexRuntime } from "./host/codex/dsh-runtime"
import { CodexGateway } from "./host/codex/gateway"
import { codexHomePath } from "./host/codex/home"
import { ACCOUNT_SERVICE, type ChatGPTSubscriptionAccount } from "./host/dependency"
import { ChatGPTUsageService } from "./host/service"
import { systemTimers } from "./host/timers"
import { UsageEngine } from "./host/usage/engine"

export { createDshCodexRuntime } from "./host/codex/dsh-runtime"
export { CodexGateway } from "./host/codex/gateway"
export { Config }

export const name = "chatgpt-usage"

export const inject = [ACCOUNT_SERVICE, "subprocess"]

export function apply(ctx: Context, config: ParsedConfig): void {
  const account = ctx.get(ACCOUNT_SERVICE) as ChatGPTSubscriptionAccount | undefined
  if (account === undefined) {
    throw new Error("chatgpt-usage: the chatgptSubscriptionAccount service is not available")
  }
  const settings = readSettings(config)
  const gateway = new CodexGateway({
    runtime: createDshCodexRuntime(ctx.subprocess),
    command: settings.command,
    codexHome: codexHomePath(),
    timers: systemTimers,
    processEnv: process.env,
  })
  const engine = new UsageEngine({
    account,
    gateway,
    timers: systemTimers,
    now: () => Date.now(),
  })
  new ChatGPTUsageService(ctx, engine)
  ctx.effect(() => () => engine.stop(), "chatgpt-usage: engine")
  void engine.start()
}
