import { mkdir } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, dirname, isAbsolute, join, resolve } from "node:path"

export function expandHome(path: string): string {
  if (path === "~") return homedir()
  if (path.startsWith("~/") || path.startsWith("~\\")) return join(homedir(), path.slice(2))
  return path
}

export function assertSafeId(id: string): string {
  if (id.length === 0 || id === "." || id === ".." || basename(id) !== id || /[\\/]/u.test(id)) {
    throw new Error("Invalid paper id.")
  }
  return id
}

export async function ensureDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true })
}

export async function atomicWrite(path: string, data: string | Uint8Array): Promise<void> {
  const { open, rename, unlink } = await import("node:fs/promises")
  await ensureDirectory(dirname(path))
  const temporary = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    handle = await open(temporary, "wx")
    await handle.writeFile(data)
    await handle.sync()
    await handle.close()
    handle = undefined
    await rename(temporary, path)
  } catch (error) {
    await handle?.close()
    await unlink(temporary).catch(() => {})
    throw error
  }
}

export function normalizedPdfPath(path: string): string {
  return resolve(expandHome(path))
}

export function absolutePdfPath(path: string): boolean {
  return isAbsolute(expandHome(path)) && path.toLowerCase().endsWith(".pdf")
}

export function slugPart(value: string, fallback: string): string {
  const slug = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
  return slug || fallback
}

export function firstAuthorFamily(authors: readonly string[]): string {
  const first = authors[0]?.trim() ?? ""
  if (first === "") return "unknown"
  if (first.includes(",")) return first.split(",")[0]?.trim() || "unknown"
  return first.split(/\s+/u).at(-1) || "unknown"
}

export function exportBaseName(
  id: string,
  title: string,
  authors: readonly string[],
  year: number | null,
  collision: boolean,
): string {
  const prefix = `${year ?? "undated"}_${slugPart(firstAuthorFamily(authors), "unknown")}_${slugPart(title, "untitled").slice(0, 60).replace(/-+$/u, "")}`
  return `${prefix}${collision ? `-${assertSafeId(id).slice(0, 8)}` : ""}.md`
}
