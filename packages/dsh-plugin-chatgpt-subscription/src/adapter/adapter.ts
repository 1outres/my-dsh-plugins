import {
  LlmError,
  type LlmModelInfo,
  type LlmResolvedModelInfo,
  type PreparedAdapterCall,
  type StreamChunk,
} from "@deepseek-ai/dsh-llm"
import { PiAiAdapter, type PiAiAdapterOptions } from "@deepseek-ai/dsh-llm-pi-ai"
import { INVALID_GRANT_MESSAGE, MISSING_SIGN_IN_MESSAGE } from "../contract"
import { mapFailureChunks, mapSubscriptionFailure } from "./failure-mapping"

export type CredentialState = "valid" | "missing" | "invalid" | "unavailable"

export interface SubscriptionAdapterPorts {
  listModels(provider: string): Promise<LlmModelInfo[]>
  resolveModel(provider: string, model: string): LlmResolvedModelInfo
  credentialState(): Promise<CredentialState>
  onAnswerEnded?: () => void
}

export class SubscriptionAdapter extends PiAiAdapter {
  constructor(
    private readonly ports: SubscriptionAdapterPorts,
    options: PiAiAdapterOptions,
  ) {
    super(options)
  }

  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return this.ports.listModels(provider)
  }

  override async resolveModel(
    provider: string,
    model: string,
    _signal?: AbortSignal,
  ): Promise<LlmResolvedModelInfo> {
    let info: LlmResolvedModelInfo | undefined
    let modelError: unknown
    try {
      info = this.ports.resolveModel(provider, model)
    } catch (error) {
      modelError = error
    }
    await this.assertCredential()
    if (info === undefined) throw modelError
    return info
  }

  override async prepareCall(
    provider: string,
    model: string,
    signal?: AbortSignal,
  ): Promise<PreparedAdapterCall> {
    let info: LlmResolvedModelInfo | undefined
    let prepared: Promise<PreparedAdapterCall> | undefined
    let modelError: unknown
    try {
      info = this.ports.resolveModel(provider, model)
      prepared = super.prepareCall(provider, model, signal)
    } catch (error) {
      modelError = error
    }
    await this.assertCredential()
    if (info === undefined || prepared === undefined) throw modelError
    const call = await prepared
    return {
      model: info,
      stream: (options) =>
        this.answerEnded(() => mapFailureChunks(call.stream(options), mapSubscriptionFailure)),
    }
  }

  override stream(options: Parameters<PiAiAdapter["stream"]>[0]): AsyncIterable<StreamChunk> {
    const inner = super.stream(options)
    return this.streamChecked(inner)
  }

  private async *streamChecked(inner: AsyncIterable<StreamChunk>): AsyncGenerator<StreamChunk> {
    await this.assertCredential()
    try {
      yield* mapFailureChunks(inner, mapSubscriptionFailure)
    } finally {
      this.ports.onAnswerEnded?.()
    }
  }

  private answerEnded(create: () => AsyncIterable<StreamChunk>): AsyncIterable<StreamChunk> {
    const onAnswerEnded = this.ports.onAnswerEnded
    if (onAnswerEnded === undefined) return create()
    return (async function* () {
      try {
        yield* create()
      } finally {
        onAnswerEnded()
      }
    })()
  }

  private async assertCredential(): Promise<void> {
    const state = await this.ports.credentialState()
    if (state === "missing") {
      throw new LlmError(MISSING_SIGN_IN_MESSAGE, "MISSING_CREDENTIAL")
    }
    if (state === "invalid") {
      throw new LlmError(INVALID_GRANT_MESSAGE, "INVALID_CREDENTIAL")
    }
    if (state === "unavailable") {
      throw new LlmError(
        "The Host could not read the saved ChatGPT sign-in. Open Settings and try again.",
        "SERVER",
      )
    }
  }
}
