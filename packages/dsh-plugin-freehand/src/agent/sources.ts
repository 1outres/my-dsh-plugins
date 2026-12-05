import type { ContextFormed } from "@deepseek-ai/dsh-llm"

declare module "@deepseek-ai/dsh-llm" {
  interface MessageSourceMap {
    "freehand-edit": { kind: "freehand-edit" } & ContextFormed
    "freehand-context": { kind: "freehand-context" } & ContextFormed
  }
}

export const EDIT_SOURCE = "freehand-edit"

export const CONTEXT_SOURCE = "freehand-context"

export const APPENDED_SUMMARY = "Added from the edited transcript.json"

export const NOTE_SUMMARY = "Note about transcript.json"
