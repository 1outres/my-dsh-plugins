import type { PresetDefinition } from "@deepseek-ai/dsh-agent-preset-registry"
import { describe, expect, it } from "vitest"
import { Config } from "../src/config"
import { presetDefinition } from "../src/preset"

type Row = PresetDefinition["plugins"][number]

function rows(options = { profileContext: false }): readonly Row[] {
  return presetDefinition(Config({}), options).plugins
}

function rowOf(id: string): Row {
  const found = rows().find((row) => row.id === id)
  if (found === undefined) throw new Error(`row ${id} is missing`)
  return found
}

describe("freehand preset", () => {
  it("mounts the standard tool rows the bridge can reach", () => {
    expect(rows().map((row) => row.id)).toEqual([
      "agent",
      "tool-fs",
      "tool-fs-search",
      "tool-jobs",
      "tool-schedule",
      "skill-filesystem",
      "tool-skill",
      "command-goal",
      "tool-goal",
      "compaction",
      "delegation",
      "tool-ask-user",
      "tool-todo",
      "tool-web",
      "present",
      "tool-office",
      "tool-plugin-manager",
      "tool-plugin-market",
    ])
  })

  it("leaves out the rows the freehand preset replaces", () => {
    const ids = rows().map((row) => row.id)
    for (const id of [
      "tool-bash",
      "tool-pwsh",
      "planning",
      "persona",
      "agent-instructions",
      "time-context",
    ]) {
      expect(ids).not.toContain(id)
    }
    expect(ids).toContain("compaction")
    expect(JSON.stringify(rows())).not.toContain("tool-result-pruner")
  })

  it("uses the configs of the standard preset", () => {
    expect(rowOf("tool-fs")).toMatchObject({ config: { applyPatch: false } })
    expect(rowOf("tool-fs-search")).toMatchObject({ config: { sampleOverCapGlobResults: false } })
    expect(rowOf("tool-todo")).toMatchObject({ config: { allowParallelInProgress: true } })
    expect(rowOf("tool-web")).toMatchObject({ config: { fetch: true, searchTimeoutMs: 60000 } })
    expect(rowOf("tool-goal")).toMatchObject({ name: "@deepseek-ai/dsh-tool-goal" })
    expect(rowOf("tool-ask-user")).toMatchObject({ name: "@deepseek-ai/dsh-tool-ask-user" })
    expect(rowOf("present")).toMatchObject({ name: "@deepseek-ai/dsh-tool-present" })
    expect(rowOf("tool-office")).toMatchObject({ name: "@deepseek-ai/dsh-tool-office" })
    expect(rowOf("tool-skill")).toMatchObject({ name: "@deepseek-ai/dsh-tool-skill" })
    expect(rowOf("tool-schedule")).toMatchObject({ name: "@deepseek-ai/dsh-tool-schedule" })
    expect(rowOf("tool-jobs")).toMatchObject({ name: "@deepseek-ai/dsh-tool-jobs" })
    expect(rowOf("command-goal")).toMatchObject({ name: "@deepseek-ai/dsh-command-goal" })
  })

  it("keeps manual-only compaction", () => {
    expect(rowOf("compaction")).toMatchObject({
      group: true,
      isolate: { compaction: true },
      config: [{ id: "compaction-basic", config: { auto: false } }, { id: "command-compact" }],
    })
  })

  it("mounts the delegation group of the standard preset", () => {
    expect(rowOf("delegation")).toMatchObject({
      group: true,
      isolate: { workflowEngine: true },
      config: [
        { id: "tool-subagent-control", config: { interrupt: false } },
        {
          id: "tool-subagent",
          config: {
            provider: "spawn",
            toolName: "subagent",
            modelSelection: true,
            modelDiscovery: true,
          },
        },
        { id: "tool-subagent-fork", config: { provider: "fork", toolName: "subagent_fork" } },
        { id: "workflow-ptc", config: { provider: "spawn" } },
        { id: "tool-workflow" },
      ],
    })
  })

  it("enables the plugin manager only where a profile context exists", () => {
    expect(
      rows({ profileContext: true }).find((row) => row.id === "tool-plugin-manager"),
    ).toMatchObject({
      disabled: false,
    })
    expect(
      rows({ profileContext: false }).find((row) => row.id === "tool-plugin-manager"),
    ).toMatchObject({
      disabled: true,
    })
    expect(rowOf("tool-plugin-market")).toMatchObject({ disabled: true })
  })

  it("gives the agent entry the whole freehand config, the bridge included", () => {
    expect(rowOf("agent")).toMatchObject({
      name: "@1outres/dsh-plugin-freehand/agent",
      config: Config({}),
    })
  })
})
