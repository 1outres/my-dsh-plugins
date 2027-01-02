import type { JsonRpcProcess } from "./jsonrpc"

export interface CodexProcessHandle extends JsonRpcProcess {
  terminate(): void
}

export interface CodexSpawnSpec {
  readonly argv: readonly string[]
  readonly cwd: string
  readonly env: NodeJS.ProcessEnv
}

export interface CodexProcessRuntime {
  resolveExecutable(command: string): Promise<string>
  spawn(spec: CodexSpawnSpec): CodexProcessHandle
}
