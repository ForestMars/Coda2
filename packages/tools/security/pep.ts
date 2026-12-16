/**
 * Provider-independent policy enforcement point for tool execution.
 *
 * Coda owns the agent-side enforcement boundary. PDPs make authorization
 * decisions; optional observers receive decision and execution lifecycle events.
 */

export interface AuthorizationContext {
  /** Trusted agent identity assigned by Coda's adapter, never model-supplied. */
  agent: string;
  /** Enforcement layer that constructed the proposed action. */
  enforcementPoint: string;
  /** Reserved for a separately verified human-approval signal. */
  userConfirmed?: boolean;
}

export interface ProposedAction {
  tool: string;
  params: Record<string, unknown>;
  callId: string;
  context?: AuthorizationContext;
}

export interface ExecutionOutcome {
  result?: unknown;
  error?: string;
  durationMs: number;
}

export interface AuthorizationDecision {
  allowed: boolean;
  provider: string;
  reason?: string;
}

export interface PolicyDecisionProvider {
  authorize(action: ProposedAction): Promise<AuthorizationDecision>;
}

/**
 * Observers can attach identity, provenance, and audit evidence without
 * becoming the policy decision point or controlling the enforcement boundary.
 */
export interface ExecutionObserver {
  onDecision?(
    action: ProposedAction,
    decision: AuthorizationDecision,
  ): Promise<void>;
  onOutcome?(
    action: ProposedAction,
    decision: AuthorizationDecision,
    outcome: ExecutionOutcome,
  ): Promise<void>;
}

async function notifyOutcome(
  observers: ExecutionObserver[],
  action: ProposedAction,
  decision: AuthorizationDecision,
  outcome: ExecutionOutcome,
): Promise<void> {
  for (const observer of observers) {
    await observer.onOutcome?.(action, decision, outcome);
  }
}

/**
 * Ask the PDP, notify observers, and invoke the executor only after an
 * affirmative decision. Decision-observer failures fail closed before the
 * protected operation. Outcome-observer failures are surfaced to the caller.
 */
export async function executeWithAuthorization<T>(
  action: ProposedAction,
  provider: PolicyDecisionProvider,
  execute: () => Promise<T>,
  observers: ExecutionObserver[] = [],
): Promise<T> {
  const decision = await provider.authorize(action);

  for (const observer of observers) {
    await observer.onDecision?.(action, decision);
  }

  if (!decision.allowed) {
    throw new Error(
      decision.reason || `Authorization denied by ${decision.provider} for ${action.tool}.`,
    );
  }

  const startedAt = Date.now();

  let result: T;
  try {
    result = await execute();
  } catch (error) {
    // Preserve the executor error if evidence reporting also fails.
    try {
      await notifyOutcome(observers, action, decision, {
        error: error instanceof Error ? error.message : String(error),
        durationMs: Date.now() - startedAt,
      });
    } catch (observerError) {
      throw new AggregateError(
        [error, observerError],
        "Tool execution and execution observation both failed.",
      );
    }
    throw error;
  }

  await notifyOutcome(observers, action, decision, {
    result,
    durationMs: Date.now() - startedAt,
  });
  return result;
}
