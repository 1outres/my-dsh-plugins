import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { LlmError } from "@deepseek-ai/dsh-llm"

/** The opencode account login that authenticates every inference request. */
export interface OpencodeLogin {
  /** Bearer token for opencode.ai/inference. Never logged. */
  readonly token: string
  /** Milliseconds since the epoch when the token stops working; undefined for a key that does not expire. */
  readonly expires: number | undefined
  /** Organization the requests bill to, sent as x-opencode-org-id. */
  readonly orgId: string | undefined
}

/** Runs `<executable> auth export` and returns its stdout. Replaceable in tests. */
export type ExportRunner = (executable: string) => Promise<string>

const EXPORT_TIMEOUT_MS = 15_000
/** Re-read the login this often, so a token opencode refreshed reaches the next request. */
const REREAD_MS = 5 * 60_000
/** Treat a token this close to expiry as expired and re-read it first. */
const EXPIRY_MARGIN_MS = 60_000

export const runExport: ExportRunner = (executable) =>
  new Promise((resolve, reject) => {
    execFile(
      executable,
      ["auth", "export"],
      { timeout: EXPORT_TIMEOUT_MS, maxBuffer: 1024 * 1024, env: process.env },
      (error, stdout) => {
        // The error message can echo stdout, which holds secrets; keep only its code.
        if (error !== null) {
          const code = (error as NodeJS.ErrnoException).code ?? "failed"
          reject(new Error(`"${executable} auth export" failed (${String(code)})`))
          return
        }
        resolve(stdout)
      },
    )
  })

/** The opencode CLI to run: the configured path, else ~/.opencode/bin/opencode, else PATH. */
export function resolveExecutable(configured: string): string {
  if (configured.trim() !== "") return configured.trim()
  const installed = join(homedir(), ".opencode", "bin", "opencode")
  return existsSync(installed) ? installed : "opencode"
}

interface ExportedCredential {
  integrationID?: unknown
  active?: unknown
  value?: {
    type?: unknown
    access?: unknown
    key?: unknown
    expires?: unknown
    metadata?: { orgID?: unknown }
  }
}

/**
 * The active opencode account login from `opencode auth export` output, or
 * undefined when the CLI holds none. An OAuth login carries `access`; a pasted
 * API key carries `key`.
 */
export function parseExport(stdout: string): OpencodeLogin | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    throw new Error("opencode auth export did not print JSON")
  }
  if (!Array.isArray(parsed)) throw new Error("opencode auth export did not print a list")
  const logins = (parsed as ExportedCredential[]).filter(
    (entry) => entry?.integrationID === "opencode",
  )
  const chosen = logins.find((entry) => entry.active === true) ?? logins[0]
  const value = chosen?.value
  if (value === undefined) return undefined
  const token =
    typeof value.access === "string" && value.access !== ""
      ? value.access
      : typeof value.key === "string" && value.key !== ""
        ? value.key
        : undefined
  if (token === undefined) return undefined
  const orgId = value.metadata?.orgID
  return {
    token,
    expires: typeof value.expires === "number" ? value.expires : undefined,
    orgId: typeof orgId === "string" && orgId !== "" ? orgId : undefined,
  }
}

function usable(login: OpencodeLogin, now: number): boolean {
  return login.expires === undefined || login.expires - EXPIRY_MARGIN_MS > now
}

/**
 * Reads the opencode login on demand and caches it. Concurrent requests share
 * one export; a stale cache is re-read in the background-free request path so
 * a refreshed token applies without a restart.
 */
export class LoginSource {
  private cached: { login: OpencodeLogin; readAt: number } | undefined
  private pending: Promise<OpencodeLogin> | undefined

  constructor(
    private readonly executable: () => string,
    private readonly run: ExportRunner = runExport,
    private readonly now: () => number = Date.now,
  ) {}

  /** The last login read, without running the CLI; undefined before the first read. */
  peek(): OpencodeLogin | undefined {
    return this.cached?.login
  }

  /** A usable login, re-reading the CLI when the cache is old or near expiry. */
  async get(): Promise<OpencodeLogin> {
    const now = this.now()
    const cached = this.cached
    if (cached !== undefined && now - cached.readAt < REREAD_MS && usable(cached.login, now)) {
      return cached.login
    }
    this.pending ??= this.read().finally(() => {
      this.pending = undefined
    })
    return this.pending
  }

  private async read(): Promise<OpencodeLogin> {
    const executable = this.executable()
    let stdout: string
    try {
      stdout = await this.run(executable)
    } catch (error) {
      throw new LlmError(
        `opencode: could not read the opencode login: ${(error as Error).message}. Install opencode or set the plugin's executable path.`,
        "MISSING_CREDENTIAL",
      )
    }
    const login = parseExport(stdout)
    if (login === undefined) {
      throw new LlmError(
        "opencode: no opencode account is signed in. Run `opencode auth login` and choose OpenCode.",
        "MISSING_CREDENTIAL",
      )
    }
    if (!usable(login, this.now())) {
      throw new LlmError(
        "opencode: the opencode login has expired. Run opencode once so it refreshes the login, or run `opencode auth login` again.",
        "AUTH",
      )
    }
    this.cached = { login, readAt: this.now() }
    return login
  }
}
