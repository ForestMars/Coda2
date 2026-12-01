import type { AuthorizationProvider } from "./pep";
import { bindableProvider } from "./providers/bindable";

/**
 * Resolve the configured PDP adapter. Bindable remains the default for this
 * change; additional providers (such as OPA) can be registered here without
 * changing tool implementations or the PEP.
 */
export function getAuthorizationProvider(
  name = process.env.AUTHORIZATION_PROVIDER || "bindable",
): AuthorizationProvider {
  switch (name.trim().toLowerCase()) {
    case "bindable":
      return bindableProvider;
    default:
      throw new Error(
        `Unsupported AUTHORIZATION_PROVIDER "${name}". Supported providers: bindable.`,
      );
  }
}
