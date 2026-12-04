import type {} from "@deepseek-ai/dsh-compaction"
import { freezeMessage, type Message, type UserMessage } from "@deepseek-ai/dsh-llm"
import {
  type SessionEventInput,
  SessionSeq,
  type ToolResultMessage,
} from "@deepseek-ai/dsh-session"
import type { ResolvedEdit, ResolvedOperation, ResolvedUserBlock } from "../core/types"
import { APPENDED_SUMMARY, EDIT_SOURCE } from "./sources"
import type { SurfaceSession } from "./surface"

export interface BatchPorts {
  readonly session: SurfaceSession
  estimate(message: Message): number
  newMessage(content: ResolvedUserBlock[], source: UserMessage["source"]): UserMessage
}

export interface EditBatch {
  inputs: SessionEventInput[]
  deferred: UserMessage[]
}

export function editBatch(ports: BatchPorts, edit: ResolvedEdit): EditBatch {
  const batch: EditBatch = { inputs: [], deferred: [] }
  for (const operation of edit.operations) addOperation(ports, batch, operation)
  return batch
}

function addOperation(ports: BatchPorts, batch: EditBatch, operation: ResolvedOperation): void {
  switch (operation.kind) {
    case "replace-user": {
      const seqs = operation.shadowedSeqs.map(SessionSeq)
      const startSeq = SessionSeq(operation.startSeq)
      const endSeq = SessionSeq(operation.endSeq)
      batch.inputs.push(prune(ports, seqs), [
        "user/message",
        ports.newMessage(operation.content, { kind: EDIT_SOURCE }),
        { surfaceOp: { op: "replace", startSeq, endSeq }, sourceEventSeqs: seqs },
      ])
      return
    }
    case "replace-tool-result": {
      const seq = SessionSeq(operation.seq)
      const event = ports.session.eventAt(seq)
      if (event?.type !== "tool/result") {
        throw new Error(`freehand: surface node ${operation.seq} is not a tool result`)
      }
      const original = messageAt(ports, seq) as ToolResultMessage
      const message = freezeMessage<ToolResultMessage>({ ...original, content: operation.content })
      batch.inputs.push(prune(ports, [seq]), [
        "tool/result",
        { ...event.data, message },
        { surfaceOp: { op: "replace", startSeq: seq, endSeq: seq }, sourceEventSeqs: [seq] },
      ])
      return
    }
    case "append-user":
      batch.deferred.push(
        ports.newMessage(operation.content, {
          kind: EDIT_SOURCE,
          form: "notice",
          summary: APPENDED_SUMMARY,
        }),
      )
      return
  }
}

function prune(ports: BatchPorts, seqs: SessionSeq[]): SessionEventInput {
  const start = seqs[0]
  const end = seqs.at(-1)
  if (start === undefined || end === undefined)
    throw new Error("freehand: a replacement needs nodes")
  const shadowedTokenCount = seqs.reduce(
    (total, seq) => total + ports.estimate(messageAt(ports, seq)),
    0,
  )
  return [
    "compaction/prune",
    { shadowedRange: { start, end }, shadowedSeqs: seqs, shadowedTokenCount },
  ]
}

function messageAt(ports: BatchPorts, seq: SessionSeq): Message {
  const event = ports.session.eventAt(seq)
  const message = event === undefined ? null : ports.session.deriveEventMessage(event)
  if (message === null) throw new Error(`freehand: surface node ${seq} has no message`)
  return message
}
