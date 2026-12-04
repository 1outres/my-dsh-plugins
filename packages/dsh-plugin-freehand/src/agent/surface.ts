import type { Message } from "@deepseek-ai/dsh-llm"
import type { Session, SessionEvent } from "@deepseek-ai/dsh-session"
import type { SurfaceNode } from "../core/types"

export type SurfaceSession = Pick<Session, "surface" | "eventAt" | "deriveEventMessage">

export function surfaceNodes(session: SurfaceSession): SurfaceNode[] {
  return session.surface.nodes.map((seq) => {
    const event = session.eventAt(seq)
    if (event === undefined) throw new Error(`freehand: surface node ${seq} has no event`)
    return nodeOf(seq, session.deriveEventMessage(event) ?? emptySystemMessage(seq, event))
  })
}

function emptySystemMessage(seq: number, event: SessionEvent): Message {
  if (event.type !== "system/message") {
    throw new Error(`freehand: surface node ${seq} has no message`)
  }
  return event.data.message
}

function nodeOf(seq: number, message: Message): SurfaceNode {
  switch (message.role) {
    case "system":
      return { seq, kind: "system", message }
    case "developer":
      return { seq, kind: "developer", message }
    case "user":
      return { seq, kind: "user", message }
    case "assistant":
      return { seq, kind: "assistant", message }
    case "tool":
      return { seq, kind: "tool", message }
  }
}
