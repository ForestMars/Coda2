import type {
  AuthorizationDecision,
  PolicyDecisionProvider,
  ProposedAction,
} from "../pep";

export interface OpaProviderOptions {
  /** OPA server origin, for example http://localhost:8181. */
  url?: string;
  /** Rego data path below /v1/data, for example coda/allow. */
  policyPath?: string;
  fetch?: typeof fetch;
}

interface OpaResponse {
  result?: unknown;
}

export function createOpaProvider(
  options: OpaProviderOptions = {},
): PolicyDecisionProvider {
  const baseUrl = (options.url ?? process.env.OPA_URL ?? "http://localhost:8181")
    .replace(/\/+$/, "");
  const policyPath = (
    options.policyPath ?? process.env.OPA_POLICY_PATH ?? "coda/allow"
  )
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
  const fetchImpl = options.fetch ?? fetch;

  if (!policyPath) {
    throw new Error("OPA policy path must identify a Rego decision, e.g. coda/allow.");
  }

  const endpoint = `${baseUrl}/v1/data/${policyPath}`;

  return {
    async authorize(action: ProposedAction): Promise<AuthorizationDecision> {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: { action } }),
      });

      if (!response.ok) {
        throw new Error(
          `OPA request failed with HTTP ${response.status} ${response.statusText}.`,
        );
      }

      const payload = (await response.json()) as OpaResponse;
      if (typeof payload.result !== "boolean") {
        throw new Error(
          `OPA returned an invalid decision from ${endpoint}; expected a boolean result.`,
        );
      }

      return {
        allowed: payload.result,
        provider: "opa",
        reason: payload.result ? undefined : "OPA denied the action.",
      };
    },
  };
}
