import {
  PAPER_READER_PACKAGE,
  type PAPER_READER_REMOTE_METHODS,
  PAPER_READER_SERVICE,
} from "../shared/remote"

export const jsonCodec = {
  mode: "strict" as const,
  typeSymbol: `${PAPER_READER_PACKAGE}/json`,
  create: () => ({ parse: (value: unknown) => value }),
}

export function parameter(name: string) {
  return { name, wire: name, source: "json" as const, codec: jsonCodec }
}

export function descriptor(
  name: (typeof PAPER_READER_REMOTE_METHODS)[number],
  parameters: readonly ReturnType<typeof parameter>[] = [],
  extra: Record<string, unknown> = {},
) {
  return {
    id: `${PAPER_READER_PACKAGE}#${name}`,
    service: PAPER_READER_SERVICE,
    namespace: PAPER_READER_SERVICE,
    method: name,
    invocation: { kind: "direct" as const },
    parameters,
    result: jsonCodec,
    ...extra,
  }
}

const stream = { mode: "stream", cancellation: { parameter: "signal" } } as const

export const PAPER_READER_CONTRIBUTION = {
  package: PAPER_READER_PACKAGE,
  descriptors: [
    descriptor("library"),
    descriptor("paper", [parameter("paperId")]),
    descriptor("section", [parameter("paperId"), parameter("sectionId")]),
    descriptor("watchLibrary", [], stream),
    descriptor("watchPaper", [parameter("paperId")], stream),
    descriptor("open", [parameter("input")]),
    descriptor("uploadPdf", [parameter("input")]),
    descriptor("search", [parameter("query"), parameter("limit")]),
    descriptor("retryTranslation", [parameter("paperId")]),
    descriptor("saveMemo", [parameter("paperId"), parameter("baseRevision"), parameter("memo")]),
    descriptor("updateTimer", [parameter("paperId"), parameter("action")]),
    descriptor("exportMarkdown", [parameter("paperId")]),
    descriptor("audio", [parameter("paperId")]),
    descriptor("watchAudio", [parameter("paperId")], stream),
    descriptor("generateAudio", [parameter("paperId")]),
    descriptor("cancelAudio", [parameter("paperId")]),
    descriptor("audioClip", [parameter("paperId"), parameter("sentenceId"), parameter("lang")]),
    descriptor("exportMp3", [parameter("paperId"), parameter("order")]),
    descriptor("ttsHealth"),
    descriptor("consultTarget", [parameter("paperId")]),
    descriptor("setConsultSession", [parameter("paperId"), parameter("sessionId")]),
    descriptor("figureImage", [parameter("paperId"), parameter("figureId")]),
    descriptor("reextract", [parameter("paperId")]),
  ],
}
