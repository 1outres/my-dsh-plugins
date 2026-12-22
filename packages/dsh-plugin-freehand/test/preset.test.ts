import type { PresetDefinition } from "@deepseek-ai/dsh-agent-preset-registry"
import { describe, expect, it } from "vitest"
import {
  AGENT_ENTRY,
  CREATOR_PRESET_ID,
  creatorPresetDefinition,
  presetDefinition,
} from "../src/preset"
import { freehandConfig } from "./config-fixture"

type Row = PresetDefinition["plugins"][number]

function rows(options = { profileContext: false }): readonly Row[] {
  return presetDefinition(freehandConfig({}), options).plugins
}

function creatorRows(options = { profileContext: false }): readonly Row[] {
  return creatorPresetDefinition(freehandConfig({}), options).plugins
}

function rowOf(list: readonly Row[], id: string): Row {
  const found = list.find((row) => row.id === id)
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
      "tool-document",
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
    expect(rowOf(rows(), "tool-fs")).toMatchObject({ config: { applyPatch: false } })
    expect(rowOf(rows(), "tool-fs-search")).toMatchObject({
      config: { sampleOverCapGlobResults: false },
    })
    expect(rowOf(rows(), "tool-todo")).toMatchObject({ config: { allowParallelInProgress: true } })
    expect(rowOf(rows(), "tool-web")).toMatchObject({
      config: { fetch: true, searchTimeoutMs: 60000 },
    })
    expect(rowOf(rows(), "tool-goal")).toMatchObject({ name: "@deepseek-ai/dsh-tool-goal" })
    expect(rowOf(rows(), "tool-ask-user")).toMatchObject({ name: "@deepseek-ai/dsh-tool-ask-user" })
    expect(rowOf(rows(), "present")).toMatchObject({ name: "@deepseek-ai/dsh-tool-present" })
    expect(rowOf(rows(), "tool-document")).toMatchObject({ name: "@deepseek-ai/dsh-tool-document" })
    expect(rowOf(rows(), "tool-skill")).toMatchObject({ name: "@deepseek-ai/dsh-tool-skill" })
    expect(rowOf(rows(), "tool-schedule")).toMatchObject({ name: "@deepseek-ai/dsh-tool-schedule" })
    expect(rowOf(rows(), "tool-jobs")).toMatchObject({ name: "@deepseek-ai/dsh-tool-jobs" })
    expect(rowOf(rows(), "command-goal")).toMatchObject({ name: "@deepseek-ai/dsh-command-goal" })
  })

  it("keeps manual-only compaction", () => {
    expect(rowOf(rows(), "compaction")).toMatchObject({
      group: true,
      isolate: { compaction: true },
      config: [{ id: "compaction-basic", config: { auto: false } }, { id: "command-compact" }],
    })
  })

  it("mounts the delegation group of the standard preset", () => {
    expect(rowOf(rows(), "delegation")).toMatchObject({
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
            agentPreset: "standard",
            allowedAgentPresets: ["standard", "freehand"],
          },
        },
        { id: "tool-subagent-fork", config: { provider: "fork", toolName: "subagent_fork" } },
        { id: "workflow-ptc", config: { provider: "spawn" } },
        { id: "tool-workflow" },
      ],
    })
  })

  it("gives a subagent child the configured preset by default", () => {
    const row = rowOf(
      presetDefinition(freehandConfig({ childPreset: "fast" })).plugins,
      "delegation",
    )
    expect(row).toMatchObject({
      config: [
        { id: "tool-subagent-control" },
        {
          id: "tool-subagent",
          config: {
            agentPreset: "fast",
            allowedAgentPresets: ["fast", "freehand"],
          },
        },
        { id: "tool-subagent-fork", config: { provider: "fork", toolName: "subagent_fork" } },
        { id: "workflow-ptc" },
        { id: "tool-workflow" },
      ],
    })
  })

  it("does not repeat freehand when it is the child preset", () => {
    const row = rowOf(
      creatorPresetDefinition(freehandConfig({ childPreset: "freehand" })).plugins,
      "delegation",
    )
    const subagent = (row.config as readonly Row[]).find((item) => item.id === "tool-subagent")
    expect(subagent).toMatchObject({
      config: {
        agentPreset: "freehand",
        allowedAgentPresets: ["freehand"],
      },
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
    expect(rowOf(rows(), "tool-plugin-market")).toMatchObject({ disabled: true })
  })

  it("gives the agent entry the whole freehand config, the bridge included", () => {
    expect(rowOf(rows(), "agent")).toMatchObject({
      name: "@loutres/dsh-plugin-freehand/agent",
      config: { creator: false, freehand: freehandConfig({}) },
    })
  })
})

describe("freehand creator preset", () => {
  it("sits right after the freehand preset", () => {
    const definition = creatorPresetDefinition(freehandConfig({}))
    expect(definition.id).toBe(CREATOR_PRESET_ID)
    expect(definition.name).toBe("Freehand Creator")
    expect(definition.description).toBeDefined()
    expect(definition.order).toBe((presetDefinition(freehandConfig({})).order as number) + 1)
  })

  it("mounts every freehand row and the cordis tools after tool-web", () => {
    const ids = creatorRows().map((row) => row.id)
    expect(ids).toEqual([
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
      "tool-cordis",
      "present",
      "tool-document",
      "tool-plugin-manager",
      "tool-plugin-market",
    ])
    expect(ids.filter((id) => id !== "tool-cordis")).toEqual(rows().map((row) => row.id))
  })

  it("keeps the same configs as the freehand preset", () => {
    expect(rowOf(creatorRows(), "tool-fs")).toEqual(rowOf(rows(), "tool-fs"))
    expect(rowOf(creatorRows(), "compaction")).toEqual(rowOf(rows(), "compaction"))
    expect(rowOf(creatorRows(), "delegation")).toEqual(rowOf(rows(), "delegation"))
    expect(rowOf(creatorRows(), "tool-cordis")).toEqual({
      id: "tool-cordis",
      name: "@deepseek-ai/dsh-tool-cordis",
    })
  })

  it("enables the plugin market only where a profile context exists, as cordis does", () => {
    expect(rowOf(creatorRows({ profileContext: true }), "tool-plugin-market")).toMatchObject({
      disabled: false,
    })
    expect(rowOf(creatorRows({ profileContext: false }), "tool-plugin-market")).toMatchObject({
      disabled: true,
    })
    expect(rowOf(creatorRows({ profileContext: true }), "tool-plugin-manager")).toMatchObject({
      disabled: false,
    })
  })

  it("gives the same agent entry the freehand config and the creator flag", () => {
    const config = freehandConfig({ bashTimeoutSeconds: 30 })
    expect(creatorPresetDefinition(config).plugins[0]).toEqual({
      id: "agent",
      name: AGENT_ENTRY,
      config: { creator: true, freehand: config },
    })
  })
})
