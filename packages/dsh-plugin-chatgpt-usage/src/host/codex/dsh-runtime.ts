import type { SubprocessRuntime } from "@deepseek-ai/dsh-subprocess"
import { PROCESS_GRACE_MS } from "./process"
import type { CodexProcessRuntime } from "./runtime"

const STDERR_BYTES = 16_384

export function createDshCodexRuntime(subprocess: SubprocessRuntime): CodexProcessRuntime {
  return {
    resolveExecutable: (command) => subprocess.resolveExecutable(command),
    spawn: (spec) =>
      subprocess.spawn({
        argv: spec.argv,
        cwd: spec.cwd,
        env: spec.env,
        graceMs: PROCESS_GRACE_MS,
        stdio: {
          stdin: "pipe",
          stdout: "pipe",
          stderr: { maxBytes: STDERR_BYTES },
        },
      }),
  }
}
