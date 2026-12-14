import { describe, expect, it } from "vitest"
import { PaperReaderOperationError } from "../src/host/errors"
import { emptyMemo, validateMemo } from "../src/host/memo"
import { MEMO_QUESTION_IDS, type PaperMemo } from "../src/shared/model"
import { PAPER_READER_TOOL_PARAMETERS } from "../src/shared/tool"

const references = [
  { id: "r000001", label: "[1]", text: "A paper.", doi: null, url: null },
  { id: "r000002", label: "[2]", text: "Another.", doi: null, url: null },
]

function catchError(run: () => unknown): PaperReaderOperationError {
  try {
    run()
  } catch (error) {
    if (error instanceof PaperReaderOperationError) return error
    throw error
  }
  throw new Error("expected an error")
}

describe("memo", () => {
  it("starts with six empty user-owned answers", () => {
    const memo = emptyMemo(5)
    for (const id of MEMO_QUESTION_IDS) expect(memo[id]).toEqual({ text: "", referenceIds: [] })
    expect(memo.revision).toBe(0)
  })

  it("accepts a whole memo at the current revision and increments it", () => {
    const current = emptyMemo(0)
    const next: PaperMemo = {
      ...current,
      q1: { text: "ユーザーの回答", referenceIds: [] },
      q6: { text: "", referenceIds: ["r000002"] },
    }
    const saved = validateMemo(next, current, 0, references, 10)
    expect(saved.revision).toBe(1)
    expect(saved.updatedAt).toBe(10)
    expect(saved.q1.text).toBe("ユーザーの回答")
    expect(saved.q6.referenceIds).toEqual(["r000002"])
  })

  it("rejects stale writes with memo_conflict and the current revision", () => {
    const current = { ...emptyMemo(0), revision: 3 }
    const error = catchError(() => validateMemo(current, current, 2, references, 1))
    expect(error.code).toBe("memo_conflict")
    expect(error.currentRevision).toBe(3)
  })

  it("rejects references outside q6, unknown ids, duplicates, and extra keys", () => {
    const current = emptyMemo(0)
    expect(
      catchError(() =>
        validateMemo(
          { ...current, q2: { text: "", referenceIds: ["r000001"] } },
          current,
          0,
          references,
          1,
        ),
      ).code,
    ).toBe("invalid_input")
    expect(
      catchError(() =>
        validateMemo(
          { ...current, q6: { text: "", referenceIds: ["r999"] } },
          current,
          0,
          references,
          1,
        ),
      ).code,
    ).toBe("invalid_input")
    expect(
      catchError(() =>
        validateMemo(
          { ...current, q6: { text: "", referenceIds: ["r000001", "r000001"] } },
          current,
          0,
          references,
          1,
        ),
      ).code,
    ).toBe("invalid_input")
    expect(
      catchError(() =>
        validateMemo(
          { ...current, q7: { text: "x", referenceIds: [] } } as PaperMemo,
          current,
          0,
          references,
          1,
        ),
      ).code,
    ).toBe("invalid_input")
  })

  it("offers the agent no way to write the memo", () => {
    expect(Object.keys(PAPER_READER_TOOL_PARAMETERS)).not.toContain("memo")
    expect(PAPER_READER_TOOL_PARAMETERS.action.enum).not.toContain("memo")
  })
})
