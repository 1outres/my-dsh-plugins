import { Context } from "@deepseek-ai/cordis"
import type { Agent } from "@deepseek-ai/dsh-agent"
import type { ToolCallBlock } from "@deepseek-ai/dsh-llm"
import { createScope } from "@deepseek-ai/dsh-scope"
import { SystemPrompt } from "@deepseek-ai/dsh-system-prompt"
import {
  defineTool,
  type ResolvedToolSet,
  type ToolDefinition,
  type ToolExecutionResult,
  ToolsService,
} from "@deepseek-ai/dsh-tools"
import { describe, expect, it } from "vitest"
import { FreehandExecutor } from "../src/agent/executor"
import { BASH_TOOL_NAME } from "../src/core/types"

const SELECTION = { provider: "deepseek", model: "deepseek-chat" }

function tool(name: string, text = name): ToolDefinition {
  return defineTool({
    name,
    description: name,
    parameters: {},
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        properties: { ok: { type: "boolean" } },
      },
      render: () => [{ type: "text", text }],
    },
    execute: async () => ({ ok: true }),
  })
}

function setup() {
  const ctx = new Context()
  new SystemPrompt(ctx, {})
  new ToolsService(ctx)
  const presetKey = {}
  const preset = createScope(ctx, presetKey)
  const agentKey = {}
  const agent = createScope(ctx, agentKey, { parent: presetKey })
  const executor = new FreehandExecutor(preset.ctx)
  preset.ctx.tools.setExecutor(executor)
  return { ctx, preset, agent, agentKey, executor }
}

async function step(ctx: Context, agentKey: object): Promise<ResolvedToolSet> {
  return ctx.tools.resolve({
    agent: agentKey as unknown as Agent,
    modelSelection: SELECTION,
    signal: new AbortController().signal,
  })
}

function call(name: string): ToolCallBlock {
  return { type: "tool-call", id: "call_1", name, arguments: "{}" } as unknown as ToolCallBlock
}

async function run(
  executor: FreehandExecutor,
  name: string,
  agentKey: object,
  toolSet: ResolvedToolSet,
): Promise<ToolExecutionResult> {
  const result = await executor.execute({
    calls: [call(name)],
    signal: new AbortController().signal,
    agent: agentKey as unknown as Agent,
    toolSet,
  })
  const first = result.results[0]
  if (first === undefined) throw new Error("expected a result")
  return first.result
}

function textOf(result: ToolExecutionResult): string {
  return result.content.map((block) => (block.type === "text" ? block.text : "")).join("")
}

describe("the freehand tool executor", () => {
  it("shows only bash in the request, though the step has more tools", async () => {
    const { ctx, preset, agent, agentKey } = setup()
    agent.ctx.tools.register(tool(BASH_TOOL_NAME))
    preset.ctx.tools.register(tool("cordis_inspect_list"))
    ctx.tools.register(tool("web_search"), { when: () => true })
    const toolSet = await step(ctx, agentKey)
    const admitted = ctx.tools
      .definitions(agentKey, toolSet)
      .map((definition) => definition.name)
      .sort()
    expect(admitted).toEqual([BASH_TOOL_NAME, "cordis_inspect_list", "web_search"])
    const assembly = await ctx.systemPrompt.assemble({ scope: agentKey, toolSet })
    expect(assembly.tools.map((schema) => schema.name)).toEqual([BASH_TOOL_NAME])
  })

  it("runs a bash call through the shared tool pipeline", async () => {
    const { ctx, agent, agentKey, executor } = setup()
    agent.ctx.tools.register(tool(BASH_TOOL_NAME, "ran"))
    const toolSet = await step(ctx, agentKey)
    const result = await run(executor, BASH_TOOL_NAME, agentKey, toolSet)
    expect(result.isError).toBe(false)
    expect(result.content).toEqual([{ type: "text", text: "ran" }])
  })

  it("refuses a direct call to a tool that is only reachable from bash", async () => {
    const { ctx, agent, agentKey, executor } = setup()
    agent.ctx.tools.register(tool(BASH_TOOL_NAME))
    ctx.tools.register(tool("web_search"))
    const toolSet = await step(ctx, agentKey)
    const result = await run(executor, "web_search", agentKey, toolSet)
    expect(result.isError).toBe(true)
    expect(result.error?.info?.code).toBe("UNKNOWN_TOOL")
    expect(textOf(result)).toContain("unknown tool")
    expect(textOf(result)).toContain("bash")
  })

  it("runs the guards of a bash call", async () => {
    const { ctx, agent, agentKey, executor } = setup()
    agent.ctx.tools.register(tool(BASH_TOOL_NAME))
    const guarded: string[] = []
    ctx.tools.guard((exec) => {
      guarded.push(exec.name)
      return exec.name === BASH_TOOL_NAME ? { reason: "bash is off" } : undefined
    })
    const toolSet = await step(ctx, agentKey)
    const result = await run(executor, BASH_TOOL_NAME, agentKey, toolSet)
    expect(guarded).toEqual([BASH_TOOL_NAME])
    expect(textOf(result)).toBe("Error: bash is off")
  })
})
