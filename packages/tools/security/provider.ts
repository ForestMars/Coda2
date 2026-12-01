import type { PolicyDecisionProvider } from "./pep";
import { createOpaProvider } from "./providers/opa";

/**
 * Resolve the configured policy decision provider.
 * OPA is the baseline provider; evidence integrations are independent.
 */
export function getAuthorizationProvider(
  name = process.env.AUTHORIZATION_PROVIDER || "opa",
): PolicyDecisionProvider {
  switch (name.trim().toLowerCase()) {
    case "opa":
      return createOpaProvider();
    default:
      throw new Error(
        `Unsupported AUTHORIZATION_PROVIDER "${name}". Supported providers: opa.`,
      );
  }
}
