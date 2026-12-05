import type { Context } from "@deepseek-ai/cordis"
import {
  projectToolSchema,
  type ToolBatchInput,
  type ToolBatchResult,
  type ToolDefinition,
  type ToolExecutor,
  type ToolModelInput,
  ToolNotFoundError,
} from "@deepseek-ai/dsh-tools"
import { executeToolBatch, ToolExecutionPipeline } from "@deepseek-ai/dsh-tools/pipeline"
import { BASH_TOOL_NAME } from "../core/types"

const DEFAULT_MAX_PARALLEL_CALLS = 10

const REACHED_FROM_BASH = "call it from inside bash with the freehand-tools command"

export class FreehandExecutor implements ToolExecutor {
  private readonly pipeline: ToolExecutionPipeline

  constructor(
    ctx: Context,
    private readonly maxParallel: () => number = () => DEFAULT_MAX_PARALLEL_CALLS,
  ) {
    this.pipeline = new ToolExecutionPipeline(ctx, {
      reject: (name, nested) =>
        nested || name === BASH_TOOL_NAME
          ? undefined
          : new ToolNotFoundError(name, REACHED_FROM_BASH),
    })
  }

  describe(tools: readonly ToolDefinition[]): ToolModelInput {
    return {
      schemas: tools
        .filter((definition) => definition.name === BASH_TOOL_NAME)
        .map((definition) => projectToolSchema(definition, false)),
    }
  }

  execute(input: ToolBatchInput): Promise<ToolBatchResult> {
    return executeToolBatch(input, this.pipeline, this.maxParallel)
  }
}
