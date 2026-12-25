import type { RemotePromptRequest } from "../shared/types"

export type PendingCardKind = "approval" | "question"

export interface PendingQuestionText {
  readonly question: string
}

export interface PendingCopy {
  readonly toolName?: string
  readonly reason?: string
  readonly questions?: readonly PendingQuestionText[]
}

export function cardKindOf(kind: RemotePromptRequest["kind"]): PendingCardKind {
  return kind === "secret" ? "question" : "approval"
}

export function titleKeyOf(kind: RemotePromptRequest["kind"]): string {
  switch (kind) {
    case "register":
      return "card.register.title"
    case "hostkey":
      return "card.hostkey.title"
    case "secret":
      return "card.secret.title"
  }
}

export function pendingCopyOf(prompt: RemotePromptRequest, title: string): PendingCopy {
  const target = prompt.target?.name
  if (cardKindOf(prompt.kind) === "question") {
    return {
      questions: [{ question: target === undefined ? title : `${title}: ${target}` }],
    }
  }
  return {
    toolName: title,
    ...(target === undefined ? {} : { reason: target }),
  }
}

export class RemotePendingInteraction {
  readonly key: string
  readonly kind: PendingCardKind
  readonly sessionId: string
  readonly prompt: RemotePromptRequest
  readonly toolName: string | undefined
  readonly reason: string | undefined
  readonly questions: readonly PendingQuestionText[] | undefined

  constructor(prompt: RemotePromptRequest, copy: PendingCopy) {
    this.key = `remote:${prompt.id}`
    this.kind = cardKindOf(prompt.kind)
    this.sessionId = prompt.sessionId
    this.prompt = prompt
    this.toolName = copy.toolName
    this.reason = copy.reason
    this.questions = copy.questions
  }
}

export function selectRemotePending(pending: unknown): RemotePendingInteraction | null {
  return pending instanceof RemotePendingInteraction ? pending : null
}
