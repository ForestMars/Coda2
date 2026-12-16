import { describe, expect, test } from "bun:test";
import {
  executeWithAuthorization,
  type ExecutionObserver,
  type PolicyDecisionProvider,
  type ProposedAction,
} from "./pep";

const action: ProposedAction = {
  tool: "github.create_issue",
  params: { repository: "ForestMars/coffee", title: "Test issue" },
  callId: "call-1",
  context: { agent: "support", enforcementPoint: "coda" },
};

describe("executeWithAuthorization", () => {
  test("executes only after an affirmative PDP decision", async () => {
    let executed = false;
    const provider: PolicyDecisionProvider = {
      async authorize() {
        return { allowed: true, provider: "test" };
      },
    };

    const result = await executeWithAuthorization(action, provider, async () => {
      executed = true;
      return { issue_number: 42 };
    });

    expect(executed).toBe(true);
    expect(result).toEqual({ issue_number: 42 });
  });

  test("does not execute when the PDP denies the action", async () => {
    let executed = false;
    const provider: PolicyDecisionProvider = {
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

  test("fails closed when the PDP is unavailable", async () => {
    let executed = false;
    const provider: PolicyDecisionProvider = {
      async authorize() {
        throw new Error("PDP unavailable");
      },
    };

    await expect(
      executeWithAuthorization(action, provider, async () => {
        executed = true;
      }),
    ).rejects.toThrow("PDP unavailable");

    expect(executed).toBe(false);
  });

  test("notifies observers of decisions and execution outcomes", async () => {
    const events: unknown[] = [];
    const provider: PolicyDecisionProvider = {
      async authorize() {
        return { allowed: true, provider: "test" };
      },
    };
    const observer: ExecutionObserver = {
      async onDecision(_action, decision) {
        events.push({ type: "decision", decision });
      },
      async onOutcome(_action, _decision, outcome) {
        events.push({ type: "outcome", outcome });
      },
    };

    await executeWithAuthorization(
      action,
      provider,
      async () => ({ issue_number: 42 }),
      [observer],
    );

    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ type: "decision" });
    expect(events[1]).toMatchObject({
      type: "outcome",
      outcome: { result: { issue_number: 42 }, durationMs: expect.any(Number) },
    });
  });

  test("notifies observers of denied decisions without invoking the executor", async () => {
    let executed = false;
    const decisions: boolean[] = [];
    const provider: PolicyDecisionProvider = {
      async authorize() {
        return { allowed: false, provider: "test" };
      },
    };
    const observer: ExecutionObserver = {
      async onDecision(_action, decision) {
        decisions.push(decision.allowed);
      },
    };

    await expect(
      executeWithAuthorization(
        action,
        provider,
        async () => {
          executed = true;
        },
        [observer],
      ),
    ).rejects.toThrow("Authorization denied");

    expect(decisions).toEqual([false]);
    expect(executed).toBe(false);
  });

  test("reports executor failures before rethrowing them", async () => {
    const outcomes: unknown[] = [];
    const provider: PolicyDecisionProvider = {
      async authorize() {
        return { allowed: true, provider: "test" };
      },
    };
    const observer: ExecutionObserver = {
      async onOutcome(_action, _decision, outcome) {
        outcomes.push(outcome);
      },
    };

    await expect(
      executeWithAuthorization(
        action,
        provider,
        async () => {
          throw new Error("executor failed");
        },
        [observer],
      ),
    ).rejects.toThrow("executor failed");

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      error: "executor failed",
      durationMs: expect.any(Number),
    });
  });
});
