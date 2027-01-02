import { PACKAGE_NAME } from "../shared/contract"
import { createUsageBridge } from "./bridge"
import { FOOTER_ID, FOOTER_ORDER, FOOTER_SLOT, NAMESPACE, SECTION_ORDER } from "./config"
import { en, ja, zh } from "./i18n"
import { USAGE_CSS } from "./styles"
import type { ClientContext, SettingsNavigation } from "./types"
import { UsageFooter } from "./UsageFooter"
import { UsageSettings } from "./UsageSettings"

export { FOOTER_ID, FOOTER_ORDER, FOOTER_SLOT, NAMESPACE, SECTION_ORDER }

export const inject = ["slots", "locale", "remote"]

const PLUGIN_ID = PACKAGE_NAME

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NAMESPACE, { en, ja, zh }), "chatgpt-usage: dictionaries")
  const t = ctx.locale.bind(NAMESPACE)

  ctx.effect(() => {
    const tag = document.createElement("style")
    tag.dataset.plugin = PLUGIN_ID
    tag.dataset.pluginCss = `${PLUGIN_ID}/usage.css`
    tag.textContent = USAGE_CSS
    document.head.append(tag)
    return () => {
      tag.remove()
    }
  }, "chatgpt-usage: stylesheet")

  const bridge = createUsageBridge(ctx)
  ctx.effect(() => () => bridge.dispose(), "chatgpt-usage: Host stream")

  const openSettings = (): void => {
    const navigation = ctx.get("settingsNavigation") as SettingsNavigation | undefined
    navigation?.open({ section: NAMESPACE })
  }

  ctx.effect(
    () =>
      ctx.slots.inject(FOOTER_SLOT, () =>
        ctx.slots.register(
          {
            name: FOOTER_SLOT,
            id: FOOTER_ID,
            order: FOOTER_ORDER,
            locale: NAMESPACE,
            inject: () => ({ bridge, openSettings }),
          },
          UsageFooter,
        ),
      ),
    "chatgpt-usage: sidebar footer",
  )

  const renderSettings = () => <UsageSettings bridge={bridge} t={t} />
  ctx.effect(
    () =>
      ctx.slots.inject("settings.section", () =>
        ctx.slots.register(
          {
            name: "settings.section",
            id: NAMESPACE,
            order: SECTION_ORDER,
            label: () => t("settings.nav"),
            locale: NAMESPACE,
          },
          renderSettings,
        ),
      ),
    "chatgpt-usage: settings section",
  )
}
