import { type Session, SessionSeq } from "@deepseek-ai/dsh-session"
import { surfaceNodes } from "../agent/surface"
import { type ContextView, contextView } from "../core/context-view"

export interface NodePrice {
  readonly seq: number
  readonly tokens: number
}

export interface ContextReaderPorts {
  inspect<T>(sessionId: string, read: (session: Session) => T): Promise<T>
  prices(session: Session): readonly NodePrice[]
  contextWindow(session: Session): number | null
  transcriptPath(sessionId: string): string
}

export function readContextView(
  ports: ContextReaderPorts,
  sessionId: string,
): Promise<ContextView> {
  return ports.inspect(sessionId, (session) => {
    const prices = new Map(ports.prices(session).map((price) => [price.seq, price.tokens]))
    const nodes = surfaceNodes(session).map((node) => {
      const tokens = prices.get(node.seq)
      if (tokens === undefined) {
        throw new Error(`freehand: the token meter has no price for surface node ${node.seq}`)
      }
      return { node, tokens, edited: session.eventAt(SessionSeq(node.seq))?.surfaceOp !== "append" }
    })
    return contextView({
      nodes,
      contextWindow: ports.contextWindow(session),
      transcriptPath: ports.transcriptPath(sessionId),
    })
  })
}
