import {
  MEMO_QUESTION_IDS,
  type MemoAnswer,
  type MemoQuestionId,
  type PaperMemo,
  type PaperReference,
} from "../shared/model"
import { fail, PaperReaderOperationError } from "./errors"

/** Maximum characters per user-written memo answer. */
export const MEMO_TEXT_LIMIT = 20_000

/** Six empty, user-owned answers. */
export function emptyMemo(now: number): PaperMemo {
  return {
    q1: { text: "", referenceIds: [] },
    q2: { text: "", referenceIds: [] },
    q3: { text: "", referenceIds: [] },
    q4: { text: "", referenceIds: [] },
    q5: { text: "", referenceIds: [] },
    q6: { text: "", referenceIds: [] },
    revision: 0,
    updatedAt: now,
  }
}

/**
 * Validate a complete user memo against the current revision (compare-and-set)
 * and the parsed references. Only q6 may select references.
 */
export function validateMemo(
  candidate: PaperMemo,
  current: PaperMemo,
  baseRevision: number,
  references: readonly PaperReference[],
  now: number,
): PaperMemo {
  if (!Number.isInteger(baseRevision) || baseRevision !== current.revision) {
    throw new PaperReaderOperationError(
      "memo_conflict",
      "The memo changed in another tab. Reload the current memo before reapplying your draft.",
      current.revision,
    )
  }
  if (typeof candidate !== "object" || candidate === null)
    fail("invalid_input", "A memo is required.")
  const allowed = new Set<string>([...MEMO_QUESTION_IDS, "revision", "updatedAt"])
  if (Object.keys(candidate).some((key) => !allowed.has(key))) {
    fail("invalid_input", "A memo may contain only q1 through q6.")
  }
  const validReferences = new Set(references.map((reference) => reference.id))
  const answers = {} as Record<MemoQuestionId, MemoAnswer>
  for (const id of MEMO_QUESTION_IDS) {
    const answer = candidate[id]
    if (
      typeof answer !== "object" ||
      answer === null ||
      typeof answer.text !== "string" ||
      !Array.isArray(answer.referenceIds) ||
      answer.referenceIds.some((reference) => typeof reference !== "string")
    ) {
      fail("invalid_input", `Memo ${id} is missing or invalid.`)
    }
    if (answer.text.length > MEMO_TEXT_LIMIT) {
      fail("invalid_input", `Memo ${id} exceeds ${MEMO_TEXT_LIMIT} characters.`)
    }
    if (id !== "q6" && answer.referenceIds.length > 0) {
      fail("invalid_input", "Only memo q6 may select references.")
    }
    if (
      answer.referenceIds.some((reference) => !validReferences.has(reference)) ||
      new Set(answer.referenceIds).size !== answer.referenceIds.length
    ) {
      fail("invalid_input", "Memo q6 contains an unknown or duplicate reference id.")
    }
    answers[id] = { text: answer.text, referenceIds: [...answer.referenceIds] }
  }
  return { ...answers, revision: current.revision + 1, updatedAt: now }
}
