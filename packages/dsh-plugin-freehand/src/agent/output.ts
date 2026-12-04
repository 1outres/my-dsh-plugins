import type { CollectedOutput } from "@deepseek-ai/dsh-shell"
import { exceedsLimit, joinLongOutput } from "../core/bash-output"

export interface OutputFiles {
  write(path: string, text: string): Promise<void>
  copy(from: string, to: string): Promise<void>
  size(path: string): Promise<number>
  readRange(path: string, start: number, length: number): Promise<string>
}

export interface OutputLimits {
  readonly maxChars: number
  readonly readMaxBytes: number
}

export interface CommandOutput {
  output: string
  fullOutputPath: string | null
}

export async function readCommandOutput(
  files: OutputFiles,
  stdout: CollectedOutput,
  outputPath: string,
  limits: OutputLimits,
): Promise<CommandOutput> {
  if (!stdout.truncated) {
    if (!exceedsLimit(stdout.text, limits.maxChars)) {
      return { output: stdout.text, fullOutputPath: null }
    }
    await files.write(outputPath, stdout.text)
    return { output: stdout.text, fullOutputPath: outputPath }
  }
  if (stdout.spillPath === undefined) {
    throw new Error("freehand bash: the shell cut the output and kept no full copy of it")
  }
  await files.copy(stdout.spillPath, outputPath)
  const size = await files.size(outputPath)
  const half = Math.floor(limits.readMaxBytes / 2)
  const head = await files.readRange(outputPath, 0, half)
  const tail = await files.readRange(outputPath, size - half, half)
  return {
    output: joinLongOutput(head, tail, size - 2 * half, outputPath),
    fullOutputPath: outputPath,
  }
}
