import { expect, test } from "bun:test";
import {
  DevoToolServerClient,
  type DevoClientPort,
  type DevoToolDefinition,
} from "./devo-mcp-client";

const catalog: DevoToolDefinition[] = [
  {
    name: "github.create_issue",
    description: "Create an issue",
    inputSchema: {
      type: "object",
      properties: { title: { type: "string" } },
      required: ["title"],
    },
  },
];

function fakeClient(overrides: Partial<DevoClientPort> = {}) {
  const calls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
  let connects = 0;
  let closes = 0;
  const client: DevoClientPort = {
    connect: async () => { connects += 1; },
    listTools: async () => ({ tools: catalog }),
    callTool: async (params) => {
      calls.push(params);
      return { structuredContent: { issue_number: 42 } };
    },
    close: async () => { closes += 1; },
    ...overrides,
  };
  return { client, calls, get connects() { return connects; }, get closes() { return closes; } };
}

test("connects once, discovers tools, and dispatches the exact MCP name and arguments", async () => {
  const fake = fakeClient();
  const client = new DevoToolServerClient(
    "http://127.0.0.1:8000/mcp",
    () => fake.client,
  );

  expect(await client.listTools()).toEqual(catalog);
  await expect(
    client.callTool("github.create_issue", { title: "Test" }),
  ).resolves.toEqual({ issue_number: 42 });

  expect(fake.connects).toBe(1);
  expect(fake.calls).toEqual([
    { name: "github.create_issue", arguments: { title: "Test" } },
  ]);
  await client.close();
  expect(fake.closes).toBe(1);
});

test("rejects tools outside the discovered catalog without making a call", async () => {
  const fake = fakeClient();
  const client = new DevoToolServerClient(
    "http://127.0.0.1:8000/mcp",
    () => fake.client,
  );

  await expect(client.callTool("github.delete_repository", {})).rejects.toThrow(
    'is not present in the discovered catalog',
  );
  expect(fake.calls).toHaveLength(0);
});

test("turns MCP isError results into thrown errors", async () => {
  const fake = fakeClient({
    callTool: async () => ({
      isError: true,
      content: [{ type: "text", text: "OPA denied the action." }],
    }),
  });
  const client = new DevoToolServerClient(
    "http://127.0.0.1:8000/mcp",
    () => fake.client,
  );

  await expect(client.callTool("github.create_issue", { title: "Test" })).rejects.toThrow(
    "OPA denied the action",
  );
});

test("fails clearly when TOOLSERVER_URL is not configured", async () => {
  let factoryCalled = false;
  const client = new DevoToolServerClient("", () => {
    factoryCalled = true;
    return fakeClient().client;
  });

  await expect(client.listTools()).rejects.toThrow("TOOLSERVER_URL is not configured");
  expect(factoryCalled).toBe(false);
});
