import { copyFile, mkdir, open, readFile, stat, writeFile } from "node:fs/promises"
import { constants, machine, release, type } from "node:os"
import { basename, dirname } from "node:path"
import type { EnvironmentFacts } from "../core/types"
import type { Clock } from "./command"

export interface HostFiles {
  read(path: string): Promise<string | null>
  write(path: string, text: string): Promise<void>
  copy(from: string, to: string): Promise<void>
  size(path: string): Promise<number>
  readRange(path: string, start: number, length: number): Promise<string>
  readBytes(path: string): Promise<Uint8Array>
  exists(path: string): Promise<boolean>
  fileText(path: string): Promise<string | null>
}

export interface HostPorts {
  readonly root: string
  readonly userInstructionsPath: string
  readonly files: HostFiles
  readonly clock: Clock
  signalNumber(name: NodeJS.Signals): number
  environment(cwd: string, gitRoot: string | null): EnvironmentFacts
}

export function nodeHost(root: string, userInstructionsPath: string): HostPorts {
  return {
    root,
    userInstructionsPath,
    files: nodeFiles,
    clock: {
      now: () => Date.now(),
      after: (ms, fire) => {
        const timer = setTimeout(fire, ms)
        return () => clearTimeout(timer)
      },
    },
    signalNumber: (name) => constants.signals[name],
    environment: (cwd, gitRoot) => ({
      cwd,
      os: `${type()} ${release()}`,
      machine: machine(),
      shell: basename(process.env.SHELL ?? "sh"),
      commandShell: "bash -c",
      date: localDate(new Date()),
      gitRoot,
    }),
  }
}

const nodeFiles: HostFiles = {
  read: async (path) => {
    try {
      return await readFile(path, "utf8")
    } catch (error) {
      if (isMissing(error)) return null
      throw error
    }
  },
  write: async (path, text) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text, "utf8")
  },
  copy: async (from, to) => {
    await mkdir(dirname(to), { recursive: true })
    await copyFile(from, to)
  },
  size: async (path) => (await stat(path)).size,
  readRange: async (path, start, length) => {
    const handle = await open(path, "r")
    try {
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buffer, 0, length, start)
      return buffer.subarray(0, bytesRead).toString("utf8")
    } finally {
      await handle.close()
    }
  },
  readBytes: async (path) => new Uint8Array(await readFile(path)),
  exists: async (path) => {
    try {
      await stat(path)
      return true
    } catch (error) {
      if (isMissing(error)) return false
      throw error
    }
  },
  fileText: async (path) => {
    try {
      if (!(await stat(path)).isFile()) return null
      return await readFile(path, "utf8")
    } catch (error) {
      if (isMissing(error)) return null
      throw error
    }
  },
}

function isMissing(error: unknown): boolean {
  const code = (error as { code?: unknown }).code
  return code === "ENOENT" || code === "ENOTDIR"
}

function localDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
