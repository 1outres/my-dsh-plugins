import { createElement } from "react"
import { SERVICE_NAME } from "../contract"
import { NAMESPACE, SECTION_ORDER } from "./config"
import { CONTRIBUTION } from "./contribution"
import { SubscriptionSettingsController } from "./controller"
import { en, ja, zh } from "./i18n"
import { SettingsPage } from "./SettingsPage"
import type { ClientContext, SubscriptionRemote } from "./types"

export const inject = ["slots", "locale", "remote"]

function isSubscriptionRemote(value: unknown): value is SubscriptionRemote {
  if (typeof value !== "object" || value === null) return false
  const face = value as Partial<SubscriptionRemote>
  return (
    typeof face.status === "function" &&
    typeof face.startSignIn === "function" &&
    typeof face.completeSignIn === "function" &&
    typeof face.cancelSignIn === "function" &&
    typeof face.signOut === "function" &&
    typeof face.refreshModels === "function"
  )
}

export async function apply(ctx: ClientContext): Promise<void> {
  const t = ctx.locale.bind(NAMESPACE)
  ctx.effect(
    () => ctx.locale.register(NAMESPACE, { en, ja, zh }),
    "chatgpt-subscription: dictionaries",
  )
  await ctx.remote.$mount(CONTRIBUTION)
  const remote = ctx.get(`remote:${SERVICE_NAME}`)
  if (!isSubscriptionRemote(remote)) {
    throw new Error("The ChatGPT subscription Remote is not mounted")
  }
  const controller = new SubscriptionSettingsController({ remote })
  ctx.effect(() => () => controller.dispose(), "chatgpt-subscription: settings state")
  void controller.start()
  const renderSettingsPage = () => createElement(SettingsPage, { controller, t })
  ctx.effect(
    () =>
      ctx.slots.inject("settings.section", () =>
        ctx.slots.register(
          {
            name: "settings.section",
            id: NAMESPACE,
            order: SECTION_ORDER,
            label: () => t("nav"),
            locale: NAMESPACE,
          },
          renderSettingsPage,
        ),
      ),
    "chatgpt-subscription: settings section",
  )
}
