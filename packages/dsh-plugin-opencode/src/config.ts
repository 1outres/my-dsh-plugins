import z from "@deepseek-ai/schemastery"

export interface Settings {
  /** The opencode CLI; empty looks in ~/.opencode/bin, then on PATH. */
  executable: string
  /** Serve the OpenCode Go subscription models as the "opencode-go" route. */
  go: boolean
  /** Serve the pay-as-you-go OpenCode Zen models as the "opencode" route. */
  zen: boolean
  /** Minutes between model-list refreshes from opencode.ai; 0 reads the list once. */
  refreshModelsMinutes: number
}

/** Plugin settings. A change reloads the plugin, which re-registers the routes. */
export const Config: z<Settings> = z.object({
  executable: z
    .string()
    .default("")
    .description("Path of the opencode CLI. Empty looks in ~/.opencode/bin, then on PATH."),
  go: z
    .boolean()
    .default(true)
    .description('Offer the OpenCode Go subscription models as the "opencode-go" provider.'),
  zen: z
    .boolean()
    .default(true)
    .description(
      'Offer the pay-as-you-go OpenCode Zen models as the "opencode" provider. Zen bills your opencode balance.',
    ),
  refreshModelsMinutes: z
    .natural()
    .default(360)
    .description("Minutes between model-list refreshes from opencode.ai. 0 reads the list once."),
})
