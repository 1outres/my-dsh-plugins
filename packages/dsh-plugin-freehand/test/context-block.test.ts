import { describe, expect, it } from "vitest"
import { type ContextPorts, gatherContextBlock } from "../src/agent/context-block"
import type { EnvironmentFacts } from "../src/core/types"

function setup(files: Record<string, string>, directories: string[] = []) {
  const environments: [string, string | null][] = []
  const ports: ContextPorts = {
    userInstructionsPath: "/home/u/.dsh/AGENTS.md",
    fileText: async (path) => files[path] ?? null,
    exists: async (path) => path in files || directories.includes(path),
    environment: (cwd, gitRoot): EnvironmentFacts => {
      environments.push([cwd, gitRoot])
      return {
        cwd,
        os: "Linux 6.1",
        machine: "x86_64",
        shell: "zsh",
        commandShell: "bash -c",
        date: "2026-12-04",
        gitRoot,
      }
    },
  }
  return { ports, environments }
}

describe("first message context", () => {
  it("holds the environment, the user's AGENTS.md and the project files from the repository root down", async () => {
    const { ports, environments } = setup(
      {
        "/home/u/.dsh/AGENTS.md": "Be brief.",
        "/repo/AGENTS.md": "Root rules.",
        "/repo/pkg/CLAUDE.md": "Package rules.",
        "/repo/pkg/app/AGENTS.md": "App rules.",
        "/repo/pkg/app/CLAUDE.md": "Not read.",
      },
      ["/repo/.git"],
    )
    const block = await gatherContextBlock(ports, "/repo/pkg/app", 40000)
    expect(environments).toEqual([["/repo/pkg/app", "/repo"]])
    expect(block).toBe(
      [
        "<context>",
        "<environment>",
        "cwd: /repo/pkg/app",
        "os: Linux 6.1 (x86_64)",
        "shell: zsh (commands run in bash -c)",
        "date: 2026-12-04",
        "git repository: /repo",
        "</environment>",
        '<user_instructions path="/home/u/.dsh/AGENTS.md">',
        "Be brief.",
        "</user_instructions>",
        '<project_instructions path="/repo/AGENTS.md">',
        "Root rules.",
        "</project_instructions>",
        '<project_instructions path="/repo/pkg/CLAUDE.md">',
        "Package rules.",
        "</project_instructions>",
        '<project_instructions path="/repo/pkg/app/AGENTS.md">',
        "App rules.",
        "</project_instructions>",
        "</context>",
        "",
        "",
      ].join("\n"),
    )
  })

  it("reads only the working directory outside a repository", async () => {
    const { ports, environments } = setup({ "/AGENTS.md": "Top.", "/work/AGENTS.md": "Here." })
    const block = await gatherContextBlock(ports, "/work", 40000)
    expect(environments).toEqual([["/work", null]])
    expect(block).toContain('<project_instructions path="/work/AGENTS.md">')
    expect(block).not.toContain("Top.")
    expect(block).not.toContain("user_instructions")
  })

  it("finds a repository whose .git is at the file system root", async () => {
    const { environments, ports } = setup({}, ["/.git"])
    await gatherContextBlock(ports, "/a/b", 40000)
    expect(environments).toEqual([["/a/b", "/"]])
  })
})
