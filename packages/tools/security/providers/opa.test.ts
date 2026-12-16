import { describe, expect, test } from "bun:test";
import type { ProposedAction } from "../pep";
import { createOpaProvider } from "./opa";

const action: ProposedAction = {
  tool: "github.create_issue",
  params: { repository: "ForestMars/coffee", title: "Test issue" },
  callId: "call-1",
  context: { agent: "support", enforcementPoint: "coda" },
};

describe("OPA policy decision provider", () => {
  test("posts the proposed action and returns an affirmative decision", async () => {
    let requestedUrl = "";
    let requestBody: unknown;
    const provider = createOpaProvider({
      url: "http://opa:8181/",
      policyPath: "coda/allow",
      fetch: async (input, init) => {
        requestedUrl = String(input);
        requestBody = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ result: true }), { status: 200 });
      },
    });

    await expect(provider.authorize(action)).resolves.toEqual({
      allowed: true,
      provider: "opa",
      reason: undefined,
    });
    expect(requestedUrl).toBe("http://opa:8181/v1/data/coda/allow");
    expect(requestBody).toEqual({ input: { action } });
  });

  test("returns a denial when OPA evaluates the policy to false", async () => {
    const provider = createOpaProvider({
      fetch: async () => new Response(JSON.stringify({ result: false }), { status: 200 }),
    });

    await expect(provider.authorize(action)).resolves.toMatchObject({
      allowed: false,
      provider: "opa",
      reason: "OPA denied the action.",
    });
  });

  test("fails closed when OPA returns an invalid decision", async () => {
    const provider = createOpaProvider({
      fetch: async () => new Response(JSON.stringify({}), { status: 200 }),
    });

    await expect(provider.authorize(action)).rejects.toThrow(
      "expected a boolean result",
    );
  });

  test("surfaces OPA transport errors", async () => {
    const provider = createOpaProvider({
      fetch: async () => new Response("unavailable", { status: 503, statusText: "Unavailable" }),
    });

    await expect(provider.authorize(action)).rejects.toThrow("HTTP 503");
  });
});
