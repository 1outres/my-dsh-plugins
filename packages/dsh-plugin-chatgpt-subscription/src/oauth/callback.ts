import { REDIRECT_HOST, REDIRECT_PATH, REDIRECT_PORT } from "../contract"

export interface CallbackValues {
  readonly code: string | undefined
  readonly state: string | undefined
  readonly clientId: string | undefined
  readonly error: string | undefined
  readonly errorDescription: string | undefined
  readonly scope: string | undefined
}

export type CallbackParse =
  | { readonly ok: true; readonly value: CallbackValues }
  | { readonly ok: false; readonly code: "callback-invalid" }

function read(params: URLSearchParams, name: string): string | undefined {
  const value = params.get(name)
  return value === null || value.length === 0 ? undefined : value
}

export function parseCallbackUrl(raw: string): CallbackParse {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { ok: false, code: "callback-invalid" }
  }
  if (
    url.protocol !== "http:" ||
    url.hostname !== REDIRECT_HOST ||
    url.port !== String(REDIRECT_PORT) ||
    url.pathname !== REDIRECT_PATH
  ) {
    return { ok: false, code: "callback-invalid" }
  }
  const scope = read(url.searchParams, "scope")
  return {
    ok: true,
    value: {
      code: read(url.searchParams, "code"),
      state: read(url.searchParams, "state"),
      clientId: read(url.searchParams, "client_id"),
      error: read(url.searchParams, "error"),
      errorDescription: read(url.searchParams, "error_description"),
      scope: scope?.split(/\s+/u).filter(Boolean).join(" "),
    },
  }
}
