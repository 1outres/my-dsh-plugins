import { PAPER_READER_NAMESPACE, PAPER_READER_PANEL_ID } from "../shared/remote"
import { PAPER_READER_TOOL } from "../shared/tool"
import { createPaperReaderBridge } from "./bridge"
import { type ConsultServices, openConsultation, sendConsultation } from "./consult"
import { createPaperReaderController } from "./controller"
import { en, ja } from "./i18n"
import { PaperReaderIcon } from "./PaperReaderIcon"
import { PaperReaderPage, type PaperReaderPageInjected } from "./PaperReaderPage"
import { PaperReaderToolLink } from "./PaperReaderToolLink"
import { browserStorage, type SnapshotStore } from "./state/store"
import { PR_CSS } from "./styles"
import type { ClientContext, PaperReaderToolProps } from "./types"

export const inject = [
  "slots",
  "locale",
  "remote",
  "layout",
  "sessions",
  "uiWorkspace",
  "remote.session",
]

export const NAMESPACE = PAPER_READER_NAMESPACE
export const PANEL_ID = PAPER_READER_PANEL_ID

const PANEL_ORDER = 30
const PLUGIN_ID = "@loutres/dsh-plugin-paper-reader"

type ToolOwnerProps = Omit<PaperReaderToolProps, "t" | "selectPaper" | "openPanel">

export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NAMESPACE)

  ctx.effect(() => ctx.locale.register(NAMESPACE, { en, ja }), "paper-reader: dictionaries")

  ctx.effect(() => {
    const tag = document.createElement("style")
    tag.dataset.plugin = PLUGIN_ID
    tag.dataset.pluginCss = `${PLUGIN_ID}/paper-reader.css`
    tag.textContent = PR_CSS
    document.head.append(tag)
    return () => {
      tag.remove()
    }
  }, "paper-reader: stylesheet")

  const bridge = createPaperReaderBridge(ctx)
  ctx.effect(() => () => bridge.dispose(), "paper-reader: remote")

  const controller = createPaperReaderController({
    bridge,
    layout: ctx.layout,
    t,
    storage: browserStorage(),
  })
  ctx.effect(() => {
    controller.start()
    return () => controller.dispose()
  }, "paper-reader: state")

  const locale: SnapshotStore<string> = {
    getSnapshot: () => ctx.locale.getSnapshot().active,
    subscribe: (listener) => ctx.locale.subscribe(listener),
  }

  type ConversationService = {
    input: {
      requestDraftInitialization(
        binding: unknown,
        options: { prompt: string; whenDraftExists: "append" },
      ): string
    }
  }
  const consultServices = (): ConsultServices => {
    const sessions = ctx.get("sessions") as ConsultServices["sessions"] | undefined
    const uiWorkspace = ctx.get("uiWorkspace") as { openSession(id: string): void } | undefined
    const remoteSession = ctx.get("remote.session") as
      | { selectModel: ConsultServices["selectModel"] }
      | undefined
    if (sessions === undefined || uiWorkspace === undefined || remoteSession === undefined) {
      throw new Error("The session services are not available in this page.")
    }
    return {
      sessions,
      selectModel: (request) => remoteSession.selectModel(request),
      prepareDraft: (binding, text) => {
        const scoped = (binding as { ctx?: { get(name: string): unknown } }).ctx
        const conversation = (scoped?.get("conversation") ?? ctx.get("conversation")) as
          | ConversationService
          | undefined
        return (
          conversation?.input.requestDraftInitialization(binding, {
            prompt: text,
            whenDraftExists: "append",
          }) === "applied"
        )
      },
      openSession: (sessionId) => uiWorkspace.openSession(sessionId),
    }
  }

  const page: PaperReaderPageInjected = {
    bridge,
    library: controller.library,
    selection: controller.selection,
    paper: controller.paper,
    sections: controller.sections,
    memo: controller.memo,
    clock: controller.clock,
    preferences: controller.preferences,
    locale,
    t,
    consult: async (input, mode) => {
      await sendConsultation(bridge, consultServices(), input, mode)
    },
    openConsult: async (paperId) => {
      await openConsultation(bridge, consultServices(), paperId)
    },
  }

  ctx.effect(
    () =>
      ctx.slots.inject("main", () =>
        ctx.slots.register(
          { name: "main", key: PANEL_ID, locale: NAMESPACE, inject: () => page },
          PaperReaderPage,
        ),
      ),
    "paper-reader: main panel",
  )

  ctx.effect(
    () =>
      ctx.slots.inject("sidebar.panellist", () =>
        ctx.slots.register(
          {
            name: "sidebar.panellist",
            id: PANEL_ID,
            order: PANEL_ORDER,
            locale: NAMESPACE,
            label: () => t("panel"),
          },
          PaperReaderIcon,
        ),
      ),
    "paper-reader: sidebar entry",
  )

  const selectPaper = (paperId: string): void => controller.selection.select(paperId)
  const openPanel = (): void => ctx.layout.selectPanel(PANEL_ID)
  const toolView = (props: ToolOwnerProps) => (
    <PaperReaderToolLink {...props} t={t} selectPaper={selectPaper} openPanel={openPanel} />
  )
  ctx.effect(
    () =>
      ctx.slots.inject("tool.call.toolview", () =>
        ctx.slots.register(
          { name: "tool.call.toolview", key: PAPER_READER_TOOL, locale: NAMESPACE },
          toolView,
        ),
      ),
    "paper-reader: chat link",
  )
}
