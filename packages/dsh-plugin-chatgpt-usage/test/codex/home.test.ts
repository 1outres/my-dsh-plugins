import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { codexHomePath, ensureCodexHome } from "../../src/host/codex/home"

const temporaryDirectories: string[] = []

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "chatgpt-usage-home-"))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

describe("Codex home", () => {
  it("lives in this plugin's data directory under the DSH home", async () => {
    const home = await temporaryDirectory()
    vi.stubEnv("DSH_HOME", home)
    expect(codexHomePath()).toBe(join(home, "data", "chatgpt-usage", "codex-home"))
  })

  it("creates a private directory and the file credential store config", async () => {
    const root = await temporaryDirectory()
    const home = join(root, "nested", "codex-home")
    await ensureCodexHome(home)
    expect((await stat(home)).mode & 0o777).toBe(0o700)
    expect(await readFile(join(home, "config.toml"), "utf8")).toBe(
      'cli_auth_credentials_store = "file"\n',
    )
    expect((await stat(join(home, "config.toml"))).mode & 0o777).toBe(0o600)
  })

  it("tightens an existing directory and config file", async () => {
    const root = await temporaryDirectory()
    const home = join(root, "codex-home")
    await ensureCodexHome(home)
    await chmod(home, 0o755)
    await chmod(join(home, "config.toml"), 0o644)
    await writeFile(join(home, "config.toml"), "other = true\n")
    await ensureCodexHome(home)
    expect((await stat(home)).mode & 0o777).toBe(0o700)
    expect(await readFile(join(home, "config.toml"), "utf8")).toBe(
      'cli_auth_credentials_store = "file"\n',
    )
    expect((await stat(join(home, "config.toml"))).mode & 0o777).toBe(0o600)
  })

  it("refuses a symlinked codex-home directory", async () => {
    const root = await temporaryDirectory()
    const target = join(root, "target")
    await mkdir(target)
    const parent = join(root, "data", "chatgpt-usage")
    await mkdir(parent, { recursive: true })
    const home = join(parent, "codex-home")
    await symlink(target, home)
    await expect(ensureCodexHome(home)).rejects.toMatchObject({ code: "setup-failed" })
    expect((await lstat(home)).isSymbolicLink()).toBe(true)
    await expect(stat(join(target, "config.toml"))).rejects.toThrow()
  })

  it("refuses a codex-home path that is not a directory", async () => {
    const root = await temporaryDirectory()
    const home = join(root, "codex-home")
    await writeFile(home, "not a directory")
    await expect(ensureCodexHome(home)).rejects.toMatchObject({ code: "setup-failed" })
  })

  it("refuses a symlinked config file without writing through it", async () => {
    const root = await temporaryDirectory()
    const home = join(root, "codex-home")
    await ensureCodexHome(home)
    const target = join(root, "target.toml")
    await writeFile(target, "untouched\n")
    await rm(join(home, "config.toml"))
    await symlink(target, join(home, "config.toml"))
    await expect(ensureCodexHome(home)).rejects.toMatchObject({ code: "setup-failed" })
    expect(await readFile(target, "utf8")).toBe("untouched\n")
  })

  it("refuses a config path that is not a regular file", async () => {
    const root = await temporaryDirectory()
    const home = join(root, "codex-home")
    await ensureCodexHome(home)
    await rm(join(home, "config.toml"))
    await mkdir(join(home, "config.toml"))
    await expect(ensureCodexHome(home)).rejects.toMatchObject({ code: "setup-failed" })
  })

  it("refuses a codex-home owned by another user", async () => {
    const root = await temporaryDirectory()
    const home = join(root, "codex-home")
    await ensureCodexHome(home)
    const uid = process.getuid?.()
    if (uid === undefined) return
    vi.spyOn(process, "getuid").mockReturnValue(uid + 1)
    await expect(ensureCodexHome(home)).rejects.toMatchObject({ code: "setup-failed" })
  })

  it("refuses a config file owned by another user", async () => {
    const root = await temporaryDirectory()
    const home = join(root, "codex-home")
    await ensureCodexHome(home)
    const uid = process.getuid?.()
    if (uid === undefined) return
    vi.spyOn(process, "getuid")
      .mockReturnValueOnce(uid)
      .mockReturnValue(uid + 1)
    await expect(ensureCodexHome(home)).rejects.toMatchObject({ code: "setup-failed" })
  })

  it("works when a parent directory is a symlink", async () => {
    const root = await temporaryDirectory()
    const target = join(root, "target")
    await mkdir(target)
    const linked = join(root, "linked-dsh")
    await symlink(target, linked)
    const home = join(linked, "data", "chatgpt-usage", "codex-home")
    await ensureCodexHome(home)
    expect((await lstat(join(target, "data", "chatgpt-usage", "codex-home"))).isDirectory()).toBe(
      true,
    )
    expect(await readFile(join(home, "config.toml"), "utf8")).toBe(
      'cli_auth_credentials_store = "file"\n',
    )
  })
})
