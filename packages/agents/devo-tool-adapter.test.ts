import { expect, test } from "bun:test";
import {
  executeDevoToolForAgent,
  listDevoToolsForAgent,
  type DevoToolAdapterDependencies,
} from "./devo-tool-adapter";
import type { DevoToolDefinition, ProposedAction } from "@sup/tools";

const supportCatalog: DevoToolDefinition[] = [
  "github.create_issue",
  "github.search_issues",
  "github.comment_issue",
  "github.closes_issue",
  "github.get_repo_info",
].map((name) => ({
  name,
  description: name,
  inputSchema: { type: "object", properties: {} },
}));

const inputs: Record<string, Record<string, unknown>> = {
  "github.create_issue": {
    title: "Test",
    body: "Body",
    labels: ["test"],
  },
  "github.search_issues": { query: "regression", state: "open" },
  "github.comment_issue": { issue_number: 51, body: "Investigated." },
  "github.closes_issue": { issue_number: 51 },
};

const expectedParams: Record<string, Record<string, unknown>> = {
  "github.create_issue": {
    repository: "ForestMars/coffee",
    title: "Test",
    body: "Body",
    labels: ["test"],
  },
  "github.search_issues": {
    repository: "ForestMars/coffee",
    query: "regression",
    state: "open",
  },
  "github.comment_issue": {
    repository: "ForestMars/coffee",
    issue_number: 51,
    body: "Investigated.",
  },
  "github.closes_issue": {
    repository: "ForestMars/coffee",
    issue_number: 51,
  },
};

function makeDependencies(
  authorize: (action: ProposedAction) => Promise<{ allowed: boolean; provider: string; reason?: string }>,
) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const authorizedActions: ProposedAction[] = [];
  const dependencies: DevoToolAdapterDependencies = {
    listTools: async () => supportCatalog,
    callTool: async (name, args) => {
      calls.push({ name, args });
      if (name === "github.get_repo_info") {
        return { owner: "ForestMars", repo: "coffee", fullName: "ForestMars/coffee" };
      }
      return { issue_number: 51, url: "https://github.com/ForestMars/coffee/issues/51" };
    },
    createPolicyProvider: () => ({
      authorize: async (action) => {
        authorizedActions.push(action);
        return authorize(action);
      },
    }),
  };
  return { dependencies, calls, authorizedActions };
}

test("discovers only the remote tools allowed for the support agent", async () => {
  const { dependencies } = makeDependencies(async () => ({
    allowed: true,
    provider: "test",
  }));

  const tools = await listDevoToolsForAgent("support", dependencies);
  expect(tools.map((tool) => tool.name)).toEqual([
    "github.create_issue",
    "github.search_issues",
    "github.comment_issue",
    "github.closes_issue",
  ]);
  expect(tools.some((tool) => tool.name === "github.get_repo_info")).toBe(false);
});

test("fails closed when an allowlisted remote capability is missing", async () => {
  const { dependencies } = makeDependencies(async () => ({
    allowed: true,
    provider: "test",
  }));
  dependencies.listTools = async () =>
    supportCatalog.filter((tool) => tool.name !== "github.comment_issue");

  await expect(listDevoToolsForAgent("support", dependencies)).rejects.toThrow(
    "github.comment_issue",
  );
});

test.each(Object.keys(inputs))(
  "%s is authorized against Devo's configured repository before dispatch",
  async (toolName) => {
    const { dependencies, calls, authorizedActions } = makeDependencies(
      async () => ({ allowed: true, provider: "opa" }),
    );

    await executeDevoToolForAgent(
      "support",
      toolName,
      inputs[toolName]!,
      dependencies,
    );

    expect(authorizedActions).toHaveLength(1);
    expect(authorizedActions[0]).toMatchObject({
      tool: toolName,
      params: expectedParams[toolName],
      context: { agent: "support", enforcementPoint: "coda" },
    });
    expect(authorizedActions[0]?.callId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(calls).toEqual([
      { name: "github.get_repo_info", args: {} },
      { name: toolName, args: inputs[toolName] },
    ]);
  },
);

test.each(Object.keys(inputs))(
  "does not invoke %s when OPA denies the action",
  async (toolName) => {
    const { dependencies, calls } = makeDependencies(async () => ({
      allowed: false,
      provider: "opa",
      reason: "policy denied",
    }));

    await expect(
      executeDevoToolForAgent(
        "support",
        toolName,
        inputs[toolName]!,
        dependencies,
      ),
    ).rejects.toThrow("policy denied");

    expect(calls).toEqual([{ name: "github.get_repo_info", args: {} }]);
  },
);

test("does not expose the internal repository identity helper to the coding agent", async () => {
  const { dependencies } = makeDependencies(async () => ({
    allowed: true,
    provider: "test",
  }));
  const codingTools = await listDevoToolsForAgent("coding", dependencies);
  expect(codingTools.some((tool) => tool.name === "github.get_repo_info")).toBe(false);
});

test("rejects repository identity helpers and calls outside the agent allowlist", async () => {
  const { dependencies, calls } = makeDependencies(async () => ({
    allowed: true,
    provider: "test",
  }));

  await expect(
    executeDevoToolForAgent("support", "github.get_repo_info", {}, dependencies),
  ).rejects.toThrow("not allowed");
  expect(calls).toHaveLength(0);
});

test("fails closed when Devo cannot establish the configured repository", async () => {
  const { dependencies, calls } = makeDependencies(async () => ({
    allowed: true,
    provider: "test",
  }));
  dependencies.callTool = async (name) => {
    calls.push({ name, args: {} });
    return {};
  };

  await expect(
    executeDevoToolForAgent(
      "support",
      "github.search_issues",
      { query: "regression" },
      dependencies,
    ),
  ).rejects.toThrow("configured fullName");
  expect(calls).toEqual([{ name: "github.get_repo_info", args: {} }]);
});
