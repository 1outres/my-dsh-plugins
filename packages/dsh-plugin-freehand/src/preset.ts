import type { PresetDefinition } from "@deepseek-ai/dsh-agent-preset-registry"
import type { FreehandConfig } from "./config"

export const PRESET_ID = "freehand"

export const AGENT_ENTRY = "@1outres/dsh-plugin-freehand/agent"

const PACKAGED_SKILLS_DIRECTORY =
  "process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('@deepseek-ai/dsh-agent-preset/package.json')), 'skills')"

export interface PresetOptions {
  readonly profileContext: boolean
}

export function presetDefinition(
  config: FreehandConfig,
  options: PresetOptions = { profileContext: false },
): PresetDefinition {
  return {
    id: PRESET_ID,
    name: "Freehand",
    description:
      "One bash tool, a short prompt, and a context the model edits as a transcript.json file.",
    order: 90,
    plugins: [
      { id: "agent", name: AGENT_ENTRY, config },
      {
        id: "tool-fs",
        name: "@deepseek-ai/dsh-tool-fs",
        config: { applyPatch: false },
      },
      {
        id: "tool-fs-search",
        name: "@deepseek-ai/dsh-tool-fs-search",
        config: { sampleOverCapGlobResults: false },
      },
      { id: "tool-jobs", name: "@deepseek-ai/dsh-tool-jobs" },
      { id: "tool-schedule", name: "@deepseek-ai/dsh-tool-schedule" },
      {
        id: "skill-filesystem",
        name: "@deepseek-ai/dsh-skill-filesystem",
        config: { customSkillDirs: [{ __jsExpr: PACKAGED_SKILLS_DIRECTORY }] },
      },
      { id: "tool-skill", name: "@deepseek-ai/dsh-tool-skill" },
      { id: "command-goal", name: "@deepseek-ai/dsh-command-goal" },
      { id: "tool-goal", name: "@deepseek-ai/dsh-tool-goal" },
      {
        id: "compaction",
        name: "cordis:group",
        group: true,
        isolate: { compaction: true },
        config: [
          {
            id: "compaction-basic",
            name: "@deepseek-ai/dsh-compaction-basic",
            config: { auto: false },
          },
          { id: "command-compact", name: "@deepseek-ai/dsh-command-compact" },
        ],
      },
      {
        id: "delegation",
        name: "cordis:group",
        group: true,
        isolate: { workflowEngine: true },
        config: [
          {
            id: "tool-subagent-control",
            name: "@deepseek-ai/dsh-tool-subagent-control",
            config: { interrupt: false },
          },
          {
            id: "tool-subagent",
            name: "@deepseek-ai/dsh-tool-subagent",
            config: {
              provider: "spawn",
              toolName: "subagent",
              modelSelection: true,
              modelDiscovery: true,
            },
          },
          {
            id: "tool-subagent-fork",
            name: "@deepseek-ai/dsh-tool-subagent",
            config: { provider: "fork", toolName: "subagent_fork" },
          },
          {
            id: "workflow-ptc",
            name: "@deepseek-ai/dsh-workflow-ptc",
            config: { provider: "spawn" },
          },
          { id: "tool-workflow", name: "@deepseek-ai/dsh-tool-workflow" },
        ],
      },
      { id: "tool-ask-user", name: "@deepseek-ai/dsh-tool-ask-user" },
      {
        id: "tool-todo",
        name: "@deepseek-ai/dsh-tool-todo",
        config: { allowParallelInProgress: true },
      },
      {
        id: "tool-web",
        name: "@deepseek-ai/dsh-tool-web",
        config: { fetch: true, searchTimeoutMs: 60000 },
      },
      { id: "present", name: "@deepseek-ai/dsh-tool-present" },
      { id: "tool-office", name: "@deepseek-ai/dsh-tool-office" },
      {
        id: "tool-plugin-manager",
        name: "@deepseek-ai/dsh-plugin-manager/tools",
        disabled: !options.profileContext,
      },
      {
        id: "tool-plugin-market",
        name: "@deepseek-ai/dsh-plugin-market/tools",
        disabled: true,
      },
    ],
  }
}
