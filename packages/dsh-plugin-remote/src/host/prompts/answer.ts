import type { RemotePromptAnswer } from "../../shared/types"
import { type PromptBroker, PromptClosedError } from "./broker"

export function answerPrompt(
  broker: PromptBroker,
  requestId: string,
  answer: RemotePromptAnswer,
): { accepted: boolean } {
  try {
    broker.answer(requestId, answer)
  } catch (error) {
    if (error instanceof PromptClosedError) return { accepted: false }
    throw error
  }
  return { accepted: true }
}
