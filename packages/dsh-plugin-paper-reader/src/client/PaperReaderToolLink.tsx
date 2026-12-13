import type { MouseEvent } from "react"
import { paperReaderOpenUri } from "../shared/tool"
import { openPaperIdFromToolResult, toolResultText } from "./open-uri"
import type { PaperReaderToolProps, ToolResultBlock } from "./types"

function isToolResult(block: object): block is ToolResultBlock {
  const candidate = block as Partial<ToolResultBlock>
  return candidate.kind === "tool-result" && Array.isArray(candidate.content)
}

export interface ToolReceipt {
  readonly failed: boolean
  readonly headline: string
  readonly text: string
  readonly paperId: string | null
}

/** Derive the compact receipt from the durable result content only. */
export function toolReceipt(block: ToolResultBlock): ToolReceipt {
  const text = toolResultText(block).trim()
  const headline = text.split("\n").find((line) => line.trim().length > 0) ?? ""
  return {
    failed: block.isError,
    headline: headline.length > 0 ? headline : (block.error?.reason ?? ""),
    text,
    paperId: openPaperIdFromToolResult(block),
  }
}

export function openFromToolLink(
  event: Pick<MouseEvent, "preventDefault">,
  paperId: string,
  props: Pick<PaperReaderToolProps, "selectPaper" | "openPanel">,
): void {
  event.preventDefault()
  props.selectPaper(paperId)
  props.openPanel()
}

export function PaperReaderToolLink(props: PaperReaderToolProps) {
  const { t } = props
  if (props.phase !== "result" || !isToolResult(props.block)) {
    return (
      <div className="pr-tool-link" role="status">
        {t("toolRunning")}
      </div>
    )
  }
  const receipt = toolReceipt(props.block)
  return (
    <div className="pr-tool-link" data-failed={receipt.failed ? "" : undefined}>
      <span>{receipt.failed ? t("toolFailed") : receipt.headline}</span>
      {receipt.paperId !== null && (
        <a
          className="pr-tool-open"
          href={paperReaderOpenUri(receipt.paperId)}
          onClick={(event) => {
            if (receipt.paperId !== null) openFromToolLink(event, receipt.paperId, props)
          }}
        >
          {t("openInPanel")}
        </a>
      )}
      {receipt.text.length > 0 && (receipt.failed || receipt.text !== receipt.headline) && (
        <details className="pr-tool-details">
          <summary>
            {receipt.failed ? receipt.headline || t("toolFailed") : t("toolDetails")}
          </summary>
          <pre>{receipt.text}</pre>
        </details>
      )}
    </div>
  )
}
