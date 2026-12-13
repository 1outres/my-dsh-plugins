import type { PaperReaderError, PaperReaderErrorCode, PaperReaderOutcome } from "../shared/model"

export class PaperReaderOperationError extends Error {
  readonly code: PaperReaderErrorCode
  readonly currentRevision?: number

  constructor(code: PaperReaderErrorCode, message: string, currentRevision?: number) {
    super(safeMessage(message))
    this.name = "PaperReaderOperationError"
    this.code = code
    this.currentRevision = currentRevision
  }
}

export function fail(code: PaperReaderErrorCode, message: string): never {
  throw new PaperReaderOperationError(code, message)
}

export function safeMessage(message: string, maximum = 500): string {
  const singleLine = message
    .replace(/[\r\n\t]+/gu, " ")
    .replace(/\s{2,}/gu, " ")
    .trim()
  return singleLine.length <= maximum ? singleLine : `${singleLine.slice(0, maximum - 1)}…`
}

export function errorOf(error: unknown): PaperReaderError {
  if (error instanceof PaperReaderOperationError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.currentRevision === undefined ? {} : { currentRevision: error.currentRevision }),
    }
  }
  return {
    code: "storage_failed",
    message: safeMessage(error instanceof Error ? error.message : String(error)),
  }
}

export async function outcome<T>(operation: () => Promise<T>): Promise<PaperReaderOutcome<T>> {
  try {
    return { status: "ok", value: await operation() }
  } catch (error) {
    return { status: "error", error: errorOf(error) }
  }
}
