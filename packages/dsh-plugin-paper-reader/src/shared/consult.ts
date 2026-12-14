import type { PaperId } from "./model"

/** Where a passage of a paper is discussed: the paper's consultation Session and its model. */
export interface ConsultTarget {
  readonly paperId: PaperId
  /** The Session that opened the paper, or the last consultation Session; null when none is known. */
  readonly sessionId: string | null
  /** Working directory of a newly created consultation Session (the papers directory). */
  readonly cwd: string
  /** Agent preset a consultation Session must run; another preset gets a new Session. */
  readonly preset: string
  readonly provider: string
  readonly model: string
  readonly reasoningEffort: string | null
}
