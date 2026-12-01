import { describe, expect, test } from "bun:test";
import {
  executeWithAuthorization,
  type AuthorizationProvider,
  type ProposedAction,
} from "./pep";

const action: ProposedAction = {
  tool: "github.create_issue",
  params: { repository: "ForestMars/coffee", title: "Test issue" },
  callId: "call-1",
};

describe("executeWithAuthorization", () => {
  test("executes and reports the outcome after an affirmative decision", async () => {
    const reported: unknown[] = [];
    const provider: AuthorizationProvider = {
      async authorize() {
        return { allowed: true, provider: "test" };
      },
      async reportOutcome(_action, _decision, outcome) {
        reported.push(outcome);
      },
    };
    const execute = async () => ({ issue_number: 42 });

    const result = await executeWithAuthorization(action, provider, execute);

    expect(result).toEqual({ issue_number: 42 });
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatchObject({
      result: { issue_number: 42 },
      durationMs: expect.any(Number),
    });
  });

  test("does not execute when authorization is denied", async () => {
    let executed = false;
    const provider: AuthorizationProvider = {
      async authorize() {
        return {
          allowed: false,
          provider: "test",
          reason: "Policy denied the action.",
        };
      },
    };

    await expect(
      executeWithAuthorization(action, provider, async () => {
        executed = true;
      }),
    ).rejects.toThrow("Policy denied the action.");

    expect(executed).toBe(false);
  });

  test("reports execution failures before rethrowing them", async () => {
    const reported: unknown[] = [];
    const provider: AuthorizationProvider = {
      async authorize() {
        return { allowed: true, provider: "test" };
      },
      async reportOutcome(_action, _decision, outcome) {
        reported.push(outcome);
      },
    };

    await expect(
      executeWithAuthorization(action, provider, async () => {
        throw new Error("executor failed");
      }),
    ).rejects.toThrow("executor failed");

    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatchObject({
      error: "executor failed",
      durationMs: expect.any(Number),
    });
  });
});
