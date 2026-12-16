import { expect, test } from "bun:test";
import {
  executeDevoToolForAgent,
  listDevoToolsForAgent,
  type DevoToolAdapterDependencies,
} from "./devo-tool-adapter";
import type { DevoToolDefinition } from "@sup/tools";

const supportCatalog: DevoToolDefinition[] = [
  "day.get",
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

test("discovers only the remote tools allowed for the support agent", async () => {
  const dependencies = {
    listTools: async () => supportCatalog,
    callTool: async () => ({}),
    createPolicyProvider: () => ({ authorize: async () => ({ allowed: true, provider: "test" }) }),
  } satisfies DevoToolAdapterDependencies;

  const tools = await listDevoToolsForAgent("support", dependencies);
  expect(tools.map((tool) => tool.name)).toEqual([
    "day.get",
    "github.create_issue",
    "github.search_issues",
    "github.comment_issue",
    "github.closes_issue",
  ]);
  expect(tools.some((tool) => tool.name === "github.get_repo_info")).toBe(false);
});


test("executes day.get through Devo for the support agent", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const dependencies: DevoToolAdapterDependencies = {
    listTools: async () => supportCatalog,
    callTool: async (name, args) => {
      calls.push({ name, args });
      return { day: "Tuesday", text: "Today is Tuesday" };
    },
    getClientTimezone: () => "America/New_York",
    createPolicyProvider: () => ({
      authorize: async () => ({ allowed: true, provider: "test" }),
    }),
  };

  const result = await executeDevoToolForAgent("support", "day.get", {}, dependencies);
  expect(result).toEqual({ day: "Tuesday", text: "Today is Tuesday" });
  expect(calls).toEqual([{
    name: "day.get",
    args: { timezone: "America/New_York" },
  }]);
});

test("fails closed when an allowlisted remote capability is missing", async () => {
  const dependencies = {
    listTools: async () => supportCatalog.filter((tool) => tool.name !== "github.comment_issue"),
    callTool: async () => ({}),
    createPolicyProvider: () => ({ authorize: async () => ({ allowed: true, provider: "test" }) }),
  } satisfies DevoToolAdapterDependencies;

  await expect(listDevoToolsForAgent("support", dependencies)).rejects.toThrow(
    "github.comment_issue",
  );
});

test("gates issue creation through the existing PEP using Devo's configured repository", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let authorizedAction: unknown;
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
        authorizedAction = action;
        return { allowed: true, provider: "opa" };
      },
    }),
  };

  const result = await executeDevoToolForAgent(
    "support",
    "github.create_issue",
    { title: "Test", body: "Body", labels: ["test"] },
    dependencies,
  );

  expect(authorizedAction).toMatchObject({
    tool: "github.create_issue",
    params: {
      repository: "ForestMars/coffee",
      title: "Test",
      body: "Body",
      labels: ["test"],
    },
  });
  expect(calls).toEqual([
    { name: "github.get_repo_info", args: {} },
    { name: "github.create_issue", args: { title: "Test", body: "Body", labels: ["test"] } },
  ]);
  expect(result).toMatchObject({ issue_number: 51 });
});

test("does not invoke Devo when OPA denies issue creation", async () => {
  const executed: string[] = [];
  const dependencies: DevoToolAdapterDependencies = {
    listTools: async () => supportCatalog,
    callTool: async (name) => {
      executed.push(name);
      if (name === "github.get_repo_info") {
        return { fullName: "ForestMars/coffee" };
      }
      return { issue_number: 51 };
    },
    createPolicyProvider: () => ({
      authorize: async () => ({ allowed: false, provider: "opa", reason: "policy denied" }),
    }),
  };

  await expect(
    executeDevoToolForAgent(
      "support",
      "github.create_issue",
      { title: "Test" },
      dependencies,
    ),
  ).rejects.toThrow("policy denied");
  expect(executed).toEqual(["github.get_repo_info"]);
});

test("rejects calls outside the agent allowlist", async () => {
  const dependencies = {
    listTools: async () => supportCatalog,
    callTool: async () => ({}),
    createPolicyProvider: () => ({ authorize: async () => ({ allowed: true, provider: "test" }) }),
  } satisfies DevoToolAdapterDependencies;

  await expect(
    executeDevoToolForAgent("support", "github.get_repo_info", {}, dependencies),
  ).rejects.toThrow("not allowed");
});
