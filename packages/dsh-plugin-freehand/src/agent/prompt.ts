import type { Agent } from "@deepseek-ai/dsh-agent"
import { PERSONA_PREFIX_SECTION, type SystemPrompt } from "@deepseek-ai/dsh-system-prompt"
import { renderPrompt } from "../core/prompt"

export const WORKING_DIRECTORY_CONTEXT = "working-directory:current"

export type PromptRegistry = Pick<
  SystemPrompt,
  "section" | "context" | "suppressRuntimeContext" | "getSectionOrder" | "getContextOrder"
>

export function registerPrompt(
  systemPrompt: PromptRegistry,
  transcriptPath: (agent: Agent) => string,
): void {
  systemPrompt.section({
    name: PERSONA_PREFIX_SECTION,
    order: systemPrompt.getSectionOrder("DEPLOYMENT_PERSONA_PREFIX"),
    complete: true,
    interpolate: false,
    text: (context) => {
      if (context.agent === undefined) {
        throw new Error("freehand: the system prompt is assembled only for an agent")
      }
      return renderPrompt({ transcriptPath: transcriptPath(context.agent), interactive: true })
    },
  })
  systemPrompt.suppressRuntimeContext()
  systemPrompt.context({
    name: WORKING_DIRECTORY_CONTEXT,
    order: systemPrompt.getContextOrder("WORKING_DIRECTORY"),
    text: "",
  })
}
