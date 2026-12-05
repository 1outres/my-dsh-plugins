import type { PromptContext, PromptSection } from "@deepseek-ai/dsh-system-prompt"
import { describe, expect, it } from "vitest"
import { registerPrompt } from "../src/agent/prompt"
import { renderPrompt } from "../src/core/prompt"

function setup() {
  const sections: PromptSection[] = []
  const contexts: PromptContext[] = []
  let suppressed = 0
  const systemPrompt = {
    section: (section: PromptSection) => {
      sections.push(section)
      return () => {}
    },
    context: (context: PromptContext) => {
      contexts.push(context)
      return () => {}
    },
    suppressRuntimeContext: () => {
      suppressed += 1
      return () => {}
    },
    getSectionOrder: (name: string) => (name === "DEPLOYMENT_PERSONA_PREFIX" ? 0 : 999),
    getContextOrder: (name: string) => (name === "WORKING_DIRECTORY" ? 100 : 999),
  }
  registerPrompt(systemPrompt as never, {
    transcriptPath: (agent) => `/h/freehand/${agent.id}/transcript.json`,
    workingDirectory: (agent) => `/work/${agent.id}`,
    progressUpdates: true,
  })
  return { sections, contexts, suppressed: () => suppressed }
}

describe("prompt registration", () => {
  it("makes Freehand's prompt the complete system prompt of each agent", () => {
    const { sections } = setup()
    expect(sections).toHaveLength(1)
    const section = sections[0] as PromptSection
    expect(section).toMatchObject({
      name: "deployment:persona-prefix",
      order: 0,
      complete: true,
      interpolate: false,
    })
    const text = section.text as (context: object) => string
    expect(text({ agent: { id: "s9" } })).toBe(
      renderPrompt({
        transcriptPath: "/h/freehand/s9/transcript.json",
        interactive: true,
        progressUpdates: true,
        workingDirectory: "/work/s9",
      }),
    )
  })

  it("fails to assemble the prompt without an agent", () => {
    const { sections } = setup()
    const text = sections[0]?.text as (context: object) => string
    expect(() => text({})).toThrow("agent")
  })

  it("removes the runtime context, including the working directory", () => {
    const { contexts, suppressed } = setup()
    expect(suppressed()).toBe(1)
    expect(contexts).toEqual([{ name: "working-directory:current", order: 100, text: "" }])
  })
})
