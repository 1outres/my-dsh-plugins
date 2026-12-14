import type { FigureBlock, PaperSection } from "../../shared/model"
import { figureLabel } from "../extract/pdf-figures"
import type { SourceFigure } from "./document"

const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/webp": "webp",
}

export interface FigureFile {
  readonly file: string
  readonly data: Uint8Array
}

/**
 * Put each figure right before the first caption sentence that names it
 * ("Figure 3: …"). A figure whose caption is not found is left out; a caption
 * that already has its figure is not given a second one.
 */
export function attachFigures(
  sections: readonly PaperSection[],
  figures: readonly SourceFigure[],
): { sections: PaperSection[]; files: FigureFile[] } {
  const byLabel = new Map<string, SourceFigure>()
  for (const figure of figures) if (!byLabel.has(figure.label)) byLabel.set(figure.label, figure)
  const files: FigureFile[] = []
  const placed = new Set<string>()
  const result = sections.map((section) => {
    const blocks: PaperSection["blocks"][number][] = []
    for (const [index, block] of section.blocks.entries()) {
      if (block.kind === "sentence" && block.role === "caption") {
        const found = figureLabel(block.en)
        const previous = section.blocks[index - 1]
        const figure = found === null ? undefined : byLabel.get(found.label)
        const already = previous?.kind === "figure" && previous.label === found?.label
        if (found !== null && figure !== undefined && !placed.has(found.label) && !already) {
          placed.add(found.label)
          const name = `${found.label.toLowerCase().replace(/\s+/gu, "-")}.${EXTENSIONS[figure.mime] ?? "bin"}`
          files.push({ file: name, data: figure.data })
          const figureBlock: FigureBlock = {
            kind: "figure",
            id: `fig-${found.label.toLowerCase().replace(/\s+/gu, "-")}`,
            label: found.label,
            file: name,
            mime: figure.mime,
            width: figure.width,
            height: figure.height,
          }
          blocks.push(figureBlock)
        }
      }
      blocks.push(block)
    }
    return { ...section, blocks }
  })
  return { sections: result, files }
}
