import { randomUUID } from "node:crypto";
import { jsonSchema } from "ai";

import {
  callDevoTool,
  listDevoTools,
  executeWithAuthorization,
  getAuthorizationProvider,
  type DevoToolDefinition,
  type PolicyDecisionProvider,
} from "@sup/tools";
import {
  getAllowedToolsForAgent,
  type AgentType,
} from "./agent-tool-registry";

export interface DevoToolAdapterDependencies {
  listTools: () => Promise<DevoToolDefinition[]>;
  callTool: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
  createPolicyProvider: () => PolicyDecisionProvider;
  getClientTimezone?: () => string;
}

const defaultDependencies: DevoToolAdapterDependencies = {
  listTools: listDevoTools,
  callTool: callDevoTool,
  createPolicyProvider: getAuthorizationProvider,
  getClientTimezone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
};

function getAllowedRemoteTools(agentType: AgentType): string[] {
  return getAllowedToolsForAgent(agentType).filter(
    (name) => name === "day.get" || name.startsWith("github."),
  );
}

/**
 * Return only the Devo catalog entries explicitly allowed for this agent.
 * A missing configured capability is an initialization error, not a silently
 * reduced tool set.
 */
export async function listDevoToolsForAgent(
  agentType: AgentType,
  dependencies: DevoToolAdapterDependencies = defaultDependencies,
): Promise<DevoToolDefinition[]> {
  const allowedNames = getAllowedRemoteTools(agentType);
  const discovered = await dependencies.listTools();
  const discoveredByName = new Map(discovered.map((tool) => [tool.name, tool]));
  const missing = allowedNames.filter((name) => !discoveredByName.has(name));

  if (missing.length > 0) {
    throw new Error(
      `Devo toolserver is missing ${agentType} agent tool(s): ${missing.join(", ")}.`,
    );
  }

  return allowedNames.map((name) => discoveredByName.get(name)!);
}

/**
 * Build AI SDK tools from Devo's canonical MCP inputSchema definitions.
 * The local registry is not consulted for remote GitHub operations.
 */
export function buildDevoToolSet(
  agentType: AgentType,
  availableTools: DevoToolDefinition[],
  dependencies: DevoToolAdapterDependencies = defaultDependencies,
) {
  const allowed = new Set(getAllowedRemoteTools(agentType));

  return Object.fromEntries(
    availableTools.map((tool) => {
      if (!allowed.has(tool.name)) {
        throw new Error(
          `Tool "${tool.name}" is not allowed for the ${agentType} agent.`,
        );
      }
      if (!tool.inputSchema) {
        throw new Error(
          `Devo tool "${tool.name}" is missing its inputSchema.`,
        );
      }

      return [
        tool.name,
        {
          description: tool.description ?? tool.name,
          inputSchema: jsonSchema(tool.inputSchema as Parameters<typeof jsonSchema>[0]),
          execute: async (input: Record<string, unknown>) =>
            executeDevoToolForAgent(
              agentType,
              tool.name,
              input,
              dependencies,
            ),
        },
      ];
    }),
  );
}

/**
 * Execute a request-scoped Devo tool. Coda's existing PEP remains in front of
 * GitHub issue creation; the Devo server owns credentials and performs the
 * actual GitHub API operation.
 */
export async function executeDevoToolForAgent(
  agentType: AgentType,
  toolName: string,
  input: Record<string, unknown>,
  dependencies: DevoToolAdapterDependencies = defaultDependencies,
): Promise<unknown> {
  if (!getAllowedRemoteTools(agentType).includes(toolName)) {
    throw new Error(
      `Tool "${toolName}" is not allowed for the ${agentType} agent.`,
    );
  }

  if (toolName === "day.get") {
    const timezone = dependencies.getClientTimezone?.() ??
      Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!timezone) {
      throw new Error("Could not determine the caller's IANA timezone for day.get.");
    }
    return dependencies.callTool(toolName, { ...input, timezone });
  }

  if (toolName !== "github.create_issue") {
    return dependencies.callTool(toolName, input);
  }

  const repoInfo = await dependencies.callTool("github.get_repo_info", {});
  if (
    !repoInfo ||
    typeof repoInfo !== "object" ||
    typeof (repoInfo as { fullName?: unknown }).fullName !== "string" ||
    !(repoInfo as { fullName: string }).fullName.trim()
  ) {
    throw new Error(
      "Devo github.get_repo_info did not return a configured fullName.",
    );
  }

  const action = {
    tool: "github.create_issue",
    params: {
      repository: (repoInfo as { fullName: string }).fullName,
      title: input.title,
      body: input.body,
      labels: input.labels,
    },
    callId: randomUUID(),
  };

  return executeWithAuthorization(
    action,
    dependencies.createPolicyProvider(),
    () => dependencies.callTool(toolName, input),
  );
}
