import { Context } from "@deepseek-ai/cordis"
import type { Agent } from "@deepseek-ai/dsh-agent"
import { createScope } from "@deepseek-ai/dsh-scope"
import { SystemPrompt } from "@deepseek-ai/dsh-system-prompt"
import {
  defineTool,
  type ResolvedToolSet,
  type ToolDefinition,
  ToolsService,
} from "@deepseek-ai/dsh-tools"
import { describe, expect, it } from "vitest"
import { type BridgeLookup, type BridgeTools, bridgeTools } from "../src/agent/bridge-dispatch"

const SELECTION = { provider: "deepseek", model: "deepseek-chat" }

function tool(name: string): ToolDefinition {
  return defineTool({
    name,
    description: name,
    parameters: {},
    output: {
      schema: { type: "object", additionalProperties: false, properties: {} },
      render: () => [],
    },
    execute: async () => ({}),
  })
}

function setup() {
  const ctx = new Context()
  new SystemPrompt(ctx, {})
  new ToolsService(ctx)
  const presetKey = {}
  const preset = createScope(ctx, presetKey)
  const agentKey = {}
  createScope(ctx, agentKey, { parent: presetKey })
  return { ctx, preset, agentKey, tools: ctx.tools }
}

function lookupOf(agentKey: object, toolSet?: ResolvedToolSet): BridgeLookup {
  return { scope: agentKey, toolSet }
}

async function step(ctx: Context, agentKey: object): Promise<ResolvedToolSet> {
  return ctx.tools.resolve({
    agent: agentKey as unknown as Agent,
    modelSelection: SELECTION,
    signal: new AbortController().signal,
  })
}

function namesOf(tools: BridgeTools, lookup: BridgeLookup): string[] {
  return tools.all(lookup).map((definition) => definition.name)
}

describe("the tools bridge table", () => {
  it("offers the tool set of the step, a conditional tool included", async () => {
    const { ctx, preset, agentKey, tools } = setup()
    ctx.tools.register(tool("plugin_manager"))
    preset.ctx.tools.register(tool("cordis_inspect_list"))
    ctx.tools.register(tool("web_search"), {
      when: ({ modelSelection }) => modelSelection.provider === "deepseek",
    })
    const toolSet = await step(ctx, agentKey)
    expect(namesOf(bridgeTools(tools, []), lookupOf(agentKey, toolSet))).toEqual([
      "cordis_inspect_list",
      "plugin_manager",
      "web_search",
    ])
  })

  it("runs a step condition with the agent, the model selection and the signal", async () => {
    const { ctx, agentKey, tools } = setup()
    const seen: unknown[] = []
    ctx.tools.register(tool("restart_harness"), {
      when: (context) => {
        seen.push(context)
        return true
      },
    })
    const signal = new AbortController().signal
    const toolSet = await ctx.tools.resolve({
      agent: agentKey as unknown as Agent,
      modelSelection: SELECTION,
      signal,
    })
    namesOf(bridgeTools(tools, []), lookupOf(agentKey, toolSet))
    expect(seen).toEqual([{ agent: agentKey, modelSelection: SELECTION, signal }])
  })

  it("keeps out a conditional tool whose condition is false", async () => {
    const { ctx, agentKey, tools } = setup()
    ctx.tools.register(tool("web_search"), { when: () => false })
    const toolSet = await step(ctx, agentKey)
    expect(namesOf(bridgeTools(tools, []), lookupOf(agentKey, toolSet))).toEqual([])
    expect(
      bridgeTools(tools, []).resolve("web_search", lookupOf(agentKey, toolSet)),
    ).toBeUndefined()
  })

  it("offers only the tools without a condition when there is no step", () => {
    const { ctx, agentKey, tools } = setup()
    ctx.tools.register(tool("plugin_manager"))
    ctx.tools.register(tool("restart_harness"), { when: () => true })
    const table = bridgeTools(tools, [])
    expect(namesOf(table, lookupOf(agentKey))).toEqual(["plugin_manager"])
    expect(table.resolve("restart_harness", lookupOf(agentKey))).toBeUndefined()
  })

  it("offers a tool the preset mounts, which the model cannot see", async () => {
    const { ctx, preset, agentKey, tools } = setup()
    preset.ctx.tools.register(tool("cordis_inspect_list"))
    const toolSet = await step(ctx, agentKey)
    expect(namesOf(bridgeTools(tools, []), lookupOf(agentKey, toolSet))).toEqual([
      "cordis_inspect_list",
    ])
  })

  it("keeps out a tool the step does not admit", async () => {
    const { ctx, preset, agentKey, tools } = setup()
    ctx.tools.register(tool("plugin_manager"))
    ctx.tools.register(tool("web_search"))
    preset.ctx.tools.register(tool("cordis_inspect_list"))
    preset.ctx.tools.restrict({ allow: ["plugin_manager"] })
    const toolSet = await step(ctx, agentKey)
    expect(namesOf(bridgeTools(tools, []), lookupOf(agentKey, toolSet))).toEqual(["plugin_manager"])
  })

  it("takes away a denied tool", async () => {
    const { ctx, agentKey, tools } = setup()
    ctx.tools.register(tool("web_search"))
    ctx.tools.register(tool("restart_harness"), { when: () => true })
    const toolSet = await step(ctx, agentKey)
    expect(namesOf(bridgeTools(tools, ["web_*"]), lookupOf(agentKey, toolSet))).toEqual([
      "restart_harness",
    ])
    expect(
      bridgeTools(tools, ["web_*"]).resolve("web_search", lookupOf(agentKey, toolSet)),
    ).toBeUndefined()
  })

  it("names the MCP servers of the tools it reaches", () => {
    const { ctx, preset, agentKey, tools } = setup()
    ctx.tools.register(tool("mcp__cosense__list_pages"))
    preset.ctx.tools.register(tool("mcp__other__read"))
    expect(bridgeTools(tools, []).mcpServers(lookupOf(agentKey))).toEqual(["cosense", "other"])
  })
})
