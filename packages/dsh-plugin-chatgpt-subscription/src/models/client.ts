import { MODELS_URL } from "../contract"
import { type FetchLike, REQUEST_TIMEOUT_MS, requestSignal } from "../http"

export interface ModelsClient {
  fetch(accessToken: string, signal?: AbortSignal): Promise<unknown>
}

export function createModelsClient(
  fetchImpl: FetchLike,
  url: string = MODELS_URL,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): ModelsClient {
  return {
    async fetch(accessToken, signal) {
      let response: Response
      try {
        response = await fetchImpl(url, {
          method: "GET",
          headers: {
            authorization: `Bearer ${accessToken}`,
            accept: "application/json",
          },
          signal: requestSignal(signal, timeoutMs),
        })
      } catch {
        throw new Error("The ChatGPT models request failed")
      }
      if (!response.ok) {
        throw new Error(`The ChatGPT models request failed (HTTP ${response.status})`)
      }
      try {
        return (await response.json()) as unknown
      } catch {
        throw new Error("The ChatGPT models response is not valid JSON")
      }
    },
  }
}
