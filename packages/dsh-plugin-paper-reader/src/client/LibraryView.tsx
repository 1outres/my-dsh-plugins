import type { PaperSummary } from "../shared/model"
import type { Translate } from "./types"

export function sourceLabel(paper: PaperSummary): string {
  switch (paper.source.kind) {
    case "pdf-path":
      return paper.source.path
    case "url":
      return paper.source.url
    case "upload":
      return paper.source.fileName
  }
}

export function LibraryView(props: {
  readonly papers: readonly PaperSummary[]
  readonly selectedId: string | null
  readonly onSelect: (paperId: string) => void
  readonly t: Translate
}) {
  return (
    <section className="pr-library" aria-label={props.t("library")}>
      <h2>{props.t("library")}</h2>
      {props.papers.length === 0 ? (
        <p className="pr-muted">{props.t("noPapers")}</p>
      ) : (
        <ul className="pr-library-list">
          {props.papers.map((paper) => (
            <li key={paper.id}>
              <button
                type="button"
                aria-current={props.selectedId === paper.id ? "page" : undefined}
                onClick={() => props.onSelect(paper.id)}
              >
                <strong>{paper.title || props.t("untitled")}</strong>
                <span>
                  {[paper.year ?? "", paper.authors.join(", ")].filter(Boolean).join(" · ")}
                </span>
                <small title={`${props.t("source")}: ${sourceLabel(paper)}`}>
                  {sourceLabel(paper)}
                </small>
                {paper.markdownPath !== null && <small>{paper.markdownPath}</small>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
