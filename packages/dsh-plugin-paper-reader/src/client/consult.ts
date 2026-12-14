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
      readonly ready: Promise<ConsultBinding>
      release(): void
    }
  }
  readonly selectModel: (request: {
    sessionId: string
    provider: string
    model: string
    reasoningEffort?: string
  }) => Promise<{ ok: boolean; error?: { message: string } }>
  /** Put text into a retained Session's composer draft before it is shown; false when refused. */
  readonly prepareDraft?: (binding: ConsultBinding, text: string) => boolean
  readonly openSession: (sessionId: string) => void
}

export interface ConsultBinding {
  readonly session: {
    prompt(
      content: { type: "text"; text: string }[],
      mode: "queue" | "steer",
    ): Promise<{ ok: boolean; error?: { message: string } }>
  }
}

type Outcome<T> = { status: "ok"; value: T } | { status: "error"; error: { message: string } }

export interface ConsultBridge {
  consultTarget(paperId: string): Promise<Outcome<ConsultTarget>>
  setConsultSession(paperId: string, sessionId: string): Promise<Outcome<ConsultTarget>>
}

/** Whether a listed Session runs the wanted preset. */
export function runsPreset(services: ConsultServices, sessionId: string, preset: string): boolean {
  const row = services.sessions.list.getSnapshot().byId[sessionId]
  return row?.projectionValues?.agentPreset === preset
}

/**
 * The paper's consultation Session: the Session that opened the paper when it
 * runs the consultation preset, otherwise a new Session with that preset and
 * model, which then becomes the paper's consultation Session.
 */
export async function consultSession(
  bridge: ConsultBridge,
  services: ConsultServices,
  paperId: string,
): Promise<{ sessionId: string; created: boolean }> {
  const target = await bridge.consultTarget(paperId)
  if (target.status === "error") throw new Error(target.error.message)
  const known = target.value.sessionId
  if (known !== null && runsPreset(services, known, target.value.preset)) {
    return { sessionId: known, created: false }
  }
  const sessionId = await services.sessions.create({
    cwd: target.value.cwd,
    agentPreset: target.value.preset,
  })
  const selected = await services.selectModel({
    sessionId,
    provider: target.value.provider,
    model: target.value.model,
    ...(target.value.reasoningEffort === null
      ? {}
      : { reasoningEffort: target.value.reasoningEffort }),
  })
  if (!selected.ok) throw new Error(selected.error?.message ?? "Could not select the model.")
  const saved = await bridge.setConsultSession(paperId, sessionId)
  if (saved.status === "error") throw new Error(saved.error.message)
  return { sessionId, created: true }
}

/** Open the paper's consultation Session without writing anything. */
export async function openConsultation(
  bridge: ConsultBridge,
  services: ConsultServices,
  paperId: string,
): Promise<{ sessionId: string; created: boolean }> {
  const found = await consultSession(bridge, services, paperId)
  services.openSession(found.sessionId)
  return found
}

/**
 * Consult about a passage: `send` posts the message at once; `draft` puts it in
 * the Session's composer unsent, to edit there. Opens the Session afterwards.
 */
export async function sendConsultation(
  bridge: ConsultBridge,
  services: ConsultServices,
  input: ConsultPromptInput,
  mode: "send" | "draft" = "send",
): Promise<{ sessionId: string; created: boolean }> {
  const found = await consultSession(bridge, services, input.paperId)
  const reference = services.sessions.retain(found.sessionId, { source: "paper-reader-consult" })
  let release = true
  try {
    const binding = await reference.ready
    const text = consultPrompt(input)
    if (mode === "draft") {
      if (services.prepareDraft === undefined || !services.prepareDraft(binding, text)) {
        throw new Error("The session's input box did not accept the text.")
      }
      // Keep the Session retained until navigation has picked up the draft.
      release = false
      setTimeout(() => reference.release(), 10_000)
    } else {
      const sent = await binding.session.prompt([{ type: "text", text }], "queue")
      if (!sent.ok)
        throw new Error(sent.error?.message ?? "The session did not accept the message.")
    }
  } finally {
    if (release) reference.release()
  }
  services.openSession(found.sessionId)
  return found
}
