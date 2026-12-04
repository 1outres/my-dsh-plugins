import type { ImageBlock } from "@deepseek-ai/dsh-llm"
import { planEdit } from "../core/planner"
import { imagePaths, resolvePlan } from "../core/resolve"
import {
  editLoadedNote,
  editRejectedNote,
  parseTranscript,
  renderTranscript,
} from "../core/transcript"
import type { ResolvedEdit, SurfaceNode } from "../core/types"
import type { ImageImport } from "./images"

export interface TranscriptPorts {
  read(path: string): Promise<string | null>
  write(path: string, text: string): Promise<void>
  importImage(path: string): Promise<ImageImport>
  nodes(): SurfaceNode[]
  apply(edit: ResolvedEdit): void
}

type LoadedEdit = { ok: true; edit: ResolvedEdit } | { ok: false; reason: string }

export async function writeTranscript(ports: TranscriptPorts, path: string): Promise<string> {
  const text = renderTranscript(ports.nodes())
  await ports.write(path, text)
  return text
}

export async function reconcileTranscript(
  ports: TranscriptPorts,
  path: string,
  written: string,
): Promise<string | null> {
  const text = await ports.read(path)
  if (text === null || text === written) return null
  const loaded = await loadEdit(ports, text)
  if (!loaded.ok) return reject(ports, path, loaded.reason)
  try {
    ports.apply(loaded.edit)
  } catch (error) {
    return reject(ports, path, `the session refused the edit: ${(error as Error).message}`)
  }
  return editLoadedNote(loaded.edit.counts)
}

async function loadEdit(ports: TranscriptPorts, text: string): Promise<LoadedEdit> {
  const parsed = parseTranscript(text)
  if (!parsed.ok) return parsed
  const planned = planEdit(ports.nodes(), parsed.items)
  if (!planned.ok) return planned
  const images = new Map<string, ImageBlock>()
  for (const path of imagePaths(planned.plan)) {
    const imported = await ports.importImage(path)
    if (!imported.ok) return imported
    images.set(path, imported.image)
  }
  return { ok: true, edit: resolvePlan(planned.plan, images) }
}

async function reject(ports: TranscriptPorts, path: string, reason: string): Promise<string> {
  await writeTranscript(ports, path)
  return editRejectedNote(reason)
}
