import { Gate, readConfig } from "@bindable-ai/gate";
import type {
  AuthorizationDecision,
  AuthorizationProvider,
  ExecutionOutcome,
  ProposedAction,
} from "../pep";

interface BindableDecisionContext {
  gate: Gate;
  call: ProposedAction;
  nativeDecision: unknown;
}

let bindableGate: Gate | undefined;

function getBindableGate(): Gate {
  if (bindableGate) return bindableGate;

  const config = readConfig(process.env);
  if (config.mode !== "connected") {
    throw new Error(
      "Bindable Gate is not connected. Set BINDABLE_AGENT_ID, BINDABLE_GATE_CREDENTIAL, and BINDABLE_API_BASE_URL.",
    );
  }

  bindableGate = new Gate(config, { gateVersion: "sup/0.0.3" });
  return bindableGate;
}

/**
 * Bindable's native Gate protocol remains responsible for receipt validation
 * and release. The PEP treats its decision/evidence as opaque provider data.
 */
export const bindableProvider: AuthorizationProvider = {
  async authorize(action: ProposedAction): Promise<AuthorizationDecision> {
    const gate = getBindableGate();
    const call = {
      tool: action.tool,
      params: action.params,
      callId: action.callId,
    };
    const decision = await gate.before(call);

    return {
      allowed: decision.outcome === "released",
      provider: "bindable",
      reason: decision.outcome === "released" ? undefined : decision.reason,
      providerData: { gate, call, nativeDecision: decision } satisfies BindableDecisionContext,
    };
  },

  async reportOutcome(
    _action: ProposedAction,
    decision: AuthorizationDecision,
    outcome: ExecutionOutcome,
  ): Promise<void> {
    if (decision.provider !== "bindable" || !decision.providerData) {
      throw new Error("Missing Bindable decision context for outcome reporting.");
    }

    const context = decision.providerData as BindableDecisionContext;
    await context.gate.after(context.call, outcome);
  },
};
