import type { ConsultTarget } from "../shared/consult"
import type { PaperBlock, PaperSection } from "../shared/model"

/** What the reader asks about: a selection, one sentence, or a whole section. */
export interface ConsultQuote {
  readonly kind: "selection" | "sentence" | "section"
  /** Selected text, or the English sentence; empty for a section. */
  readonly text: string
  /** Japanese translation of the sentence (or of the sentence holding the selection), when known. */
  readonly translation: string | null
  /** English of the sentence holding a selection, as context. */
  readonly sentence: string | null
  readonly sectionId: string
  readonly sectionLabel: string
}

export interface ConsultPromptInput {
  readonly paperId: string
  readonly title: string
  readonly quote: ConsultQuote
  readonly question: string
}

/** The message sent to the consultation Session. Plain text, quoted verbatim. */
export function consultPrompt(input: ConsultPromptInput): string {
  const { quote } = input
  const lines = [
    "論文リーダーからの相談です。",
    `論文: ${input.title} (paper id: ${input.paperId})`,
    `セクション: ${quote.sectionLabel} (section id: ${quote.sectionId})`,
  ]
  const block = (label: string, text: string): void => {
    lines.push("", `${label}:`, ...text.split("\n").map((line) => `> ${line}`))
  }
  if (quote.kind === "section") {
    lines.push("", "対象: このセクション全体")
  } else {
    block(quote.kind === "selection" ? "選んだ部分" : "原文", quote.text)
    if (quote.kind === "selection" && quote.sentence !== null && quote.sentence !== quote.text) {
      block("その部分を含む文（原文）", quote.sentence)
    }
    if (quote.translation !== null) block("訳", quote.translation)
  }
  lines.push(
    "",
    `質問: ${input.question.trim() || "これについて説明してください。"}`,
    "",
    `前後の文脈が必要なら paper_reader ツールの read_section（paperId: ${input.paperId}, section: ${quote.sectionId}）で本文と訳を読めます。`,
  )
  return lines.join("\n")
}

export function sentenceQuote(
  block: Extract<PaperBlock, { kind: "sentence" }>,
  section: Pick<PaperSection, "id">,
  sectionLabel: string,
): ConsultQuote {
  return {
    kind: "sentence",
    text: block.en,
    translation: block.ja,
    sentence: null,
    sectionId: section.id,
    sectionLabel,
  }
}

/** Minimal surface of the DSH client services used to consult a Session. */
export interface ConsultServices {
  readonly sessions: {
    readonly list: {
      getSnapshot(): {
        byId: Readonly<
          Record<string, { projectionValues?: Readonly<Record<string, unknown>> } | undefined>
        >
      }
    }
    create(options: { cwd?: string; agentPreset?: string }): Promise<string>
    retain(
      id: string,
      options: { source: string },
    ): {
      readonly ready: Promise<{
        readonly session: {
          prompt(
            content: { type: "text"; text: string }[],
            mode: "queue" | "steer",
          ): Promise<{ ok: boolean; error?: { message: string } }>
        }
      }>
      release(): void
    }
  }
  readonly selectModel: (request: {
    sessionId: string
    provider: string
    model: string
    reasoningEffort?: string
  }) => Promise<{ ok: boolean; error?: { message: string } }>
  readonly openSession: (sessionId: string) => void
}

export interface ConsultBridge {
  consultTarget(
    paperId: string,
  ): Promise<
    { status: "ok"; value: ConsultTarget } | { status: "error"; error: { message: string } }
  >
  setConsultSession(
    paperId: string,
    sessionId: string,
  ): Promise<
    { status: "ok"; value: ConsultTarget } | { status: "error"; error: { message: string } }
  >
}

/** Whether a listed Session runs the wanted preset. */
export function runsPreset(services: ConsultServices, sessionId: string, preset: string): boolean {
  const row = services.sessions.list.getSnapshot().byId[sessionId]
  return row?.projectionValues?.agentPreset === preset
}

/**
 * Send one consultation: to the paper's Session when it runs the consultation
 * preset, otherwise to a new Session with that preset and model, which then
 * becomes the paper's consultation Session. Opens the Session afterwards.
 */
export async function sendConsultation(
  bridge: ConsultBridge,
  services: ConsultServices,
  input: ConsultPromptInput,
): Promise<{ sessionId: string; created: boolean }> {
  const target = await bridge.consultTarget(input.paperId)
  if (target.status === "error") throw new Error(target.error.message)
  let sessionId = target.value.sessionId
  let created = false
  if (sessionId === null || !runsPreset(services, sessionId, target.value.preset)) {
    sessionId = await services.sessions.create({
      cwd: target.value.cwd,
      agentPreset: target.value.preset,
    })
    created = true
    const selected = await services.selectModel({
      sessionId,
      provider: target.value.provider,
      model: target.value.model,
      ...(target.value.reasoningEffort === null
        ? {}
        : { reasoningEffort: target.value.reasoningEffort }),
    })
    if (!selected.ok) throw new Error(selected.error?.message ?? "Could not select the model.")
    const saved = await bridge.setConsultSession(input.paperId, sessionId)
    if (saved.status === "error") throw new Error(saved.error.message)
  }
  const reference = services.sessions.retain(sessionId, { source: "paper-reader-consult" })
  try {
    const binding = await reference.ready
    const sent = await binding.session.prompt(
      [{ type: "text", text: consultPrompt(input) }],
      "queue",
    )
    if (!sent.ok) throw new Error(sent.error?.message ?? "The session did not accept the message.")
  } finally {
    reference.release()
  }
  services.openSession(sessionId)
  return { sessionId, created }
}
