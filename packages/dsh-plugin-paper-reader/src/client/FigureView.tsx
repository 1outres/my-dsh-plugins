import { useEffect, useState } from "react"
import type { FigureBlock } from "../shared/model"
import type { Translate } from "./types"

/** A figure or table image of the paper, loaded from the host on demand. */
export function FigureView(props: {
  readonly block: FigureBlock
  readonly load?: (figureId: string) => Promise<string>
  readonly t: Translate
}) {
  const { block, load, t } = props
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (load === undefined) return
    let active = true
    setFailed(false)
    load(block.id).then(
      (value) => {
        if (active) setUrl(value)
      },
      () => {
        if (active) setFailed(true)
      },
    )
    return () => {
      active = false
    }
  }, [block.id, load])
  return (
    <figure className="pr-figure" data-figure-id={block.id}>
      {url !== null ? (
        <a href={url} target="_blank" rel="noreferrer" title={t("figureOpen")}>
          <img
            src={url}
            alt={block.label}
            width={block.width ?? undefined}
            height={block.height ?? undefined}
            loading="lazy"
          />
        </a>
      ) : (
        <div
          className="pr-figure-placeholder"
          style={
            block.width !== null && block.height !== null
              ? { aspectRatio: `${block.width} / ${block.height}` }
              : undefined
          }
        >
          {failed
            ? t("figureFailed", { label: block.label })
            : t("figureLoading", { label: block.label })}
        </div>
      )}
    </figure>
  )
}
