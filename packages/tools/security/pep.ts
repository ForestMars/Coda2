/**
 * Provider-neutral policy enforcement point for tool execution.
 *
 * The PEP owns the allow/deny boundary. Providers retain their native
 * decision and evidence semantics behind this interface.
 */

export interface ProposedAction {
  tool: string;
  params: Record<string, unknown>;
  callId: string;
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
  /** Opaque provider-native decision/evidence. The PEP never interprets it. */
  providerData?: unknown;
}

export interface AuthorizationProvider {
  authorize(action: ProposedAction): Promise<AuthorizationDecision>;
  reportOutcome?(
    action: ProposedAction,
    decision: AuthorizationDecision,
    outcome: ExecutionOutcome,
  ): Promise<void>;
}

/**
 * Authorize an action before executing it, then report the execution outcome
 * to providers that support post-execution reporting.
 */
export async function executeWithAuthorization<T>(
  action: ProposedAction,
  provider: AuthorizationProvider,
  execute: () => Promise<T>,
): Promise<T> {
  const decision = await provider.authorize(action);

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
    await provider.reportOutcome?.(action, decision, {
      error: error instanceof Error ? error.message : String(error),
      durationMs: Date.now() - startedAt,
    });
    throw error;
  }

  await provider.reportOutcome?.(action, decision, {
    result,
    durationMs: Date.now() - startedAt,
  });

  return result;
}
