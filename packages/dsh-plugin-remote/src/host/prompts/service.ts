import type { Context } from "@deepseek-ai/cordis"
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol"
import type { RemotePromptAnswer, RemotePromptEvent } from "../../shared/types"
import { answerPrompt } from "./answer"
import type { PromptBroker } from "./broker"
import { promptEvents } from "./stream"

/**
 * The broker, kept off the public API. The Gateway calls Remote methods with a
 * Cordis service proxy as `this`, where a JS private field would throw, so the
 * field is symbol-keyed instead.
 */
const BROKER = Symbol("remotePromptBroker")

/**
 * Browser bridge: the card stream and the answer call. It carries only card
 * descriptions and user-entered values, never the transcript.
 */
export class RemotePromptService extends TypertRemoteService {
  [BROKER]: PromptBroker

  constructor(ctx: Context, broker: PromptBroker) {
    super(ctx, "remotePrompt")
    this[BROKER] = broker
  }

  @Remote({ mode: "stream" })
  async *prompts(signal?: AbortSignal): AsyncIterable<RemotePromptEvent> {
    yield* promptEvents(this[BROKER], signal)
  }

  @Remote
  async answer(requestId: string, answer: RemotePromptAnswer): Promise<{ accepted: boolean }> {
    return answerPrompt(this[BROKER], requestId, answer)
  }
}
