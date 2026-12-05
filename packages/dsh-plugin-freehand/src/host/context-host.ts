import type { Session } from "@deepseek-ai/dsh-session"
import type { ContextView } from "../core/context-view"
import { sessionPaths } from "../core/files"
import { contextSeqProjection } from "./context-seq"
import { type NodePrice, readContextView } from "./context-view"

export interface ContextViewApi {
  view(sessionId: string): Promise<ContextView>
}

export interface ContextHostServices {
  readonly sessionProjections: {
    register(definition: typeof contextSeqProjection): Promise<unknown>
  }
  readonly sessionQuery: {
    inspectSession<T>(sessionId: string, read: (session: Session) => T): Promise<T>
  }
  readonly tokenMeter: {
    measure(session: Session): { readonly nodes: readonly NodePrice[] }
    contextPressure(session: Session): { readonly contextWindow?: number }
  }
}

export async function wireContextView(
  services: ContextHostServices,
  root: string,
  serve: (api: ContextViewApi) => void,
): Promise<void> {
  await services.sessionProjections.register(contextSeqProjection)
  serve({
    view: (sessionId) =>
      readContextView(
        {
          inspect: (id, read) => services.sessionQuery.inspectSession(id, read),
          prices: (session) => services.tokenMeter.measure(session).nodes,
          contextWindow: (session) =>
            services.tokenMeter.contextPressure(session).contextWindow ?? null,
          transcriptPath: (id) => sessionPaths(root, id).transcript,
        },
        sessionId,
      ),
  })
}
