import { constants, type Stats } from "node:fs"
import { chmod, lstat, mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { dshPath } from "@deepseek-ai/dsh-home-paths"
import { CodexError } from "./errors"

const CREDENTIAL_STORE_CONFIG = 'cli_auth_credentials_store = "file"\n'

export function codexHomePath(): string {
  return dshPath("data", "chatgpt-usage", "codex-home")
}

function currentUid(): number | undefined {
  return typeof process.getuid === "function" ? process.getuid() : undefined
}

function assertOwner(info: { uid: number }, description: string): void {
  const uid = currentUid()
  if (uid !== undefined && info.uid !== uid) {
    throw new CodexError("setup-failed", `${description} is owned by another user`)
  }
}

async function lstatOrUndefined(path: string): Promise<Stats | undefined> {
  try {
    return await lstat(path)
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined
    throw error
  }
}

export async function ensureCodexHome(home: string): Promise<void> {
  let homeInfo = await lstatOrUndefined(home)
  if (homeInfo === undefined) {
    await mkdir(home, { recursive: true, mode: 0o700 })
    homeInfo = await lstat(home)
  }
  if (homeInfo.isSymbolicLink()) {
    throw new CodexError("setup-failed", "The Codex home must not be a symlink")
  }
  if (!homeInfo.isDirectory()) {
    throw new CodexError("setup-failed", "The Codex home must be a directory")
  }
  assertOwner(homeInfo, "The Codex home")
  await chmod(home, 0o700)
  const config = join(home, "config.toml")
  const configInfo = await lstatOrUndefined(config)
  if (configInfo !== undefined) {
    if (configInfo.isSymbolicLink()) {
      throw new CodexError("setup-failed", "The Codex config must not be a symlink")
    }
    if (!configInfo.isFile()) {
      throw new CodexError("setup-failed", "The Codex config must be a regular file")
    }
    assertOwner(configInfo, "The Codex config")
  }
  await writeFile(config, CREDENTIAL_STORE_CONFIG, {
    mode: 0o600,
    flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0),
  })
  await chmod(config, 0o600)
}
