import { randomUUID } from "node:crypto";
import { jsonSchema } from "ai";

import {
  callDevoTool,
  listDevoTools,
  executeWithAuthorization,
  getAuthorizationProvider,
  type DevoToolDefinition,
  type PolicyDecisionProvider,
  type ProposedAction,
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
}

const defaultDependencies: DevoToolAdapterDependencies = {
  listTools: listDevoTools,
  callTool: callDevoTool,
  createPolicyProvider: getAuthorizationProvider,
};

// Repo identity is an adapter dependency, not a capability the model needs.
const REPOSITORY_INFO_TOOL = "github.get_repo_info";

function getAllowedRemoteTools(agentType: AgentType): string[] {
  return getAllowedToolsForAgent(agentType).filter(
    (name) => name.startsWith("github.") && name !== REPOSITORY_INFO_TOOL,
  );
}

async function getConfiguredRepository(
  dependencies: DevoToolAdapterDependencies,
): Promise<string> {
  const repoInfo = await dependencies.callTool(REPOSITORY_INFO_TOOL, {});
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
  return (repoInfo as { fullName: string }).fullName;
}

/**
 * Construct a canonical resource-scoped action from the trusted Devo
 * repository identity and the validated agent tool arguments. Never accept
 * repository identity or agent identity from model-supplied arguments.
 */
function buildProposedAction(
  agentType: AgentType,
  toolName: string,
  repository: string,
  input: Record<string, unknown>,
): ProposedAction {
  let params: Record<string, unknown>;

  switch (toolName) {
    case "github.create_issue":
      params = {
        repository,
        title: input.title,
        body: input.body,
        labels: input.labels,
      };
      break;
    case "github.search_issues":
      params = {
        repository,
        query: input.query,
        state: input.state,
      };
      break;
    case "github.comment_issue":
      params = {
        repository,
        issue_number: input.issue_number,
        body: input.body,
      };
      break;
    case "github.closes_issue":
      params = {
        repository,
        issue_number: input.issue_number,
      };
      break;
    default:
      throw new Error(`No authorization action mapping exists for "${toolName}".`);
  }

  return {
    tool: toolName,
    params,
    callId: randomUUID(),
    context: {
      agent: agentType,
      enforcementPoint: "coda",
    },
  };
}

/**
 * Return only the Devo catalog entries explicitly allowed for this agent.
 * The repository-info helper is required for resource binding but is kept
 * internal; it is not exposed as a model-callable tool.
 */
export async function listDevoToolsForAgent(
  agentType: AgentType,
  dependencies: DevoToolAdapterDependencies = defaultDependencies,
): Promise<DevoToolDefinition[]> {
  const allowedNames = getAllowedRemoteTools(agentType);
  const discovered = await dependencies.listTools();
  const discoveredByName = new Map(discovered.map((tool) => [tool.name, tool]));
  const requiredNames = [...allowedNames, REPOSITORY_INFO_TOOL];
  const missing = requiredNames.filter((name) => !discoveredByName.has(name));

  if (missing.length > 0) {
    throw new Error(
      `Devo toolserver is missing ${agentType} agent capability/capabilities: ${missing.join(", ")}.`,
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
 * Execute a GitHub operation only after Coda's PDP authorizes a canonical,
 * repository-scoped action. This protects every GitHub issue operation
 * exposed to the Coda agents, including reads and writes.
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

  const repository = await getConfiguredRepository(dependencies);
  const action = buildProposedAction(agentType, toolName, repository, input);

  return executeWithAuthorization(
    action,
    dependencies.createPolicyProvider(),
    () => dependencies.callTool(toolName, input),
  );
}
