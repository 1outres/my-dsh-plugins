import z from "@deepseek-ai/schemastery"

export interface PluginSettings {
  readonly command: string
}

export const Config = z.object({
  command: z
    .string()
    .pattern(/\S/)
    .default("codex")
    .description("Name or absolute path of the Codex CLI executable.")
    .volatile(),
})

export type ParsedConfig = {
  command: { get(): string }
}

export function readSettings(config: ParsedConfig): PluginSettings {
  return { command: config.command.get() }
}
