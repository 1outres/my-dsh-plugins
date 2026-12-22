import type { Agent } from "@deepseek-ai/dsh-agent"

export function isSubagentChild(agent: Pick<Agent, "session">): boolean {
  return agent.session.header.origin === "subagent"
}
