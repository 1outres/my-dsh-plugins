import { access, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { PaperReaderRecord } from "../shared/model"
import type { PaperStore } from "./contract"
import type { SourceDocument } from "./parse/document"
import { attachFigures } from "./parse/figures"
import { atomicWrite } from "./paths"

const MARKER = ".checked"

export interface FigureBackfillDeps {
  readonly store: Pick<PaperStore, "list" | "update" | "sourcePath" | "figureDir">
  readonly extractPdf: (bytes: Uint8Array) => Promise<SourceDocument>
}

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  )

/**
 * Give papers opened before figure support their figures: re-read each saved
 * PDF once, cut out its figures and insert them before their captions. The
 * text and its translations are left exactly as they are.
 */
export async function backfillFigures(deps: FigureBackfillDeps): Promise<number> {
  let added = 0
  for (const record of deps.store.list()) {
    const id = record.summary.id
    const dir = deps.store.figureDir(id)
    if (await exists(join(dir, MARKER))) continue
    if (hasFigures(record)) {
      await mark(dir)
      continue
    }
    const pdf = deps.store.sourcePath(id, "pdf")
    if (!(await exists(pdf))) {
      await mark(dir)
      continue
    }
    try {
      const document = await deps.extractPdf(new Uint8Array(await readFile(pdf)))
      const attached = attachFigures(record.sections, document.figures ?? [])
      if (attached.files.length > 0) {
        for (const figure of attached.files) await atomicWrite(join(dir, figure.file), figure.data)
        await deps.store.update(id, (current) => ({
          ...current,
          sections: attachFigures(current.sections, document.figures ?? []).sections,
        }))
        added += attached.files.length
      }
    } catch {
      // Leave the paper as it was; the next start tries again.
      continue
    }
    await mark(dir)
  }
  return added
}

function hasFigures(record: PaperReaderRecord): boolean {
  return record.sections.some((section) => section.blocks.some((block) => block.kind === "figure"))
}

async function mark(dir: string): Promise<void> {
  await atomicWrite(join(dir, MARKER), "").catch(() =>
    writeFile(join(dir, MARKER), "").catch(() => undefined),
  )
}
