import { writeClipboard } from "@deepseek-ai/dsh-client-ui-primitives/client"

export function copyText(text: string): Promise<boolean> {
  return writeClipboard(text)
}
