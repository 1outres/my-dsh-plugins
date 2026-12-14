import { randomUUID } from "node:crypto"
import { unlink } from "node:fs/promises"
import { join } from "node:path"
import type { SourceDocument } from "../parse/document"
import { atomicWrite } from "../paths"
import { type OcrPort, ocrToDocument } from "./ocr"
import { extractPdf, renderPdfRegions } from "./pdf"
import type { FigureRegion } from "./pdf-figures"

export interface SmartPdfDeps {
  readonly ocr: OcrPort
  /** Whether OCR is enabled now. */
  readonly enabled: () => boolean
  /** Directory the OCR server may read (under its allowed directory). */
  readonly tmpDir: string
  readonly warn?: (message: string) => void
  /** Free GPU memory held by other local models (the TTS server) before OCR runs. */
  readonly beforeOcr?: () => Promise<void>
}

/**
 * Extract a PDF with the layout-aware OCR model (PaddleOCR-VL through the
 * paper-ocr server), falling back to the PDF text layer when OCR is off or
 * fails. Metadata (title, authors, arXiv id) always comes from the PDF itself.
 */
export function createPdfExtractor(
  deps: SmartPdfDeps,
): (bytes: Uint8Array) => Promise<SourceDocument> {
  return async (bytes) => {
    const fromText = await extractPdf(bytes)
    if (!deps.enabled() || !(await deps.ocr.available())) return fromText
    const path = join(deps.tmpDir, `${randomUUID()}.pdf`)
    try {
      await atomicWrite(path, bytes)
      await deps.beforeOcr?.().catch(() => undefined)
      const pages = await deps.ocr.parse(path)
      const regions: FigureRegion[] = []
      const document = ocrToDocument(pages, fromText.metadata, regions)
      const prose = document.blocks.filter((block) => block.kind === "paragraph").length
      if (prose < 5) throw new Error("OCR found almost no text")
      const rendered = await renderPdfRegions(bytes, regions).catch(() => [])
      return {
        ...document,
        figures: rendered.map((figure) => ({
          label: figure.label,
          kind: figure.kind,
          data: figure.png,
          mime: "image/png" as const,
          width: figure.width,
          height: figure.height,
        })),
      }
    } catch (error) {
      deps.warn?.(
        `paper-reader: OCR failed, using the PDF text layer: ${error instanceof Error ? error.message : String(error)}`,
      )
      return fromText
    } finally {
      await unlink(path).catch(() => undefined)
    }
  }
}
