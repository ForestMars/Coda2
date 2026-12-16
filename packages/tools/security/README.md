# Tool authorization

Coda owns the agent-side policy enforcement point (PEP). The PEP asks a
policy decision provider (PDP) for an allow/deny decision and invokes the
protected tool only after an affirmative decision.

## Enforcement flow

Coda applies three separate controls:

1. The agent tool registry limits which capabilities each agent can discover.
2. The Devo adapter constructs a canonical proposed action using the configured
   repository returned by Devo. Repository and agent identity are not accepted
   from model-supplied tool arguments.
3. The Coda PEP asks the configured PDP and dispatches the MCP operation only
   after an allow decision.

The adapter submits every GitHub issue operation to the PEP:
`github.create_issue`, `github.search_issues`, `github.comment_issue`,
and `github.closes_issue`. Actions contain the canonical tool name,
resource-scoped parameters, a call ID, and trusted context identifying the
invoking Coda agent and enforcement point.

The `github.get_repo_info` operation is an internal adapter dependency. It
establishes the configured repository identity and is not exposed to the model
as a callable tool.

## OPA PDP

OPA is the default policy decision provider. It uses OPA's Data API and sends
the proposed action as `input.action`:

```json
{
  "input": {
    "action": {
      "tool": "github.create_issue",
      "params": {
        "repository": "your-org/your-repo",
        "title": "Example"
      },
      "callId": "...",
      "context": {
        "agent": "support",
        "enforcementPoint": "coda"
      }
    }
  }
}
```

The configured policy query must return a boolean. The default query is
`data.coda.allow`, which corresponds to the example policy in
`policy/authorization.rego`.

Configuration:

- `AUTHORIZATION_PROVIDER=opa` (default)
- `OPA_URL=http://localhost:8181` (default)
- `OPA_POLICY_PATH=coda/allow` (default)

OPA must be reachable and the policy must be loaded. Transport errors,
non-success HTTP responses, and malformed decisions fail closed: the protected
tool does not execute.

The sample policy remains deny-by-default and uses a placeholder repository.
It illustrates allow rules for create, search, and comment operations. Close
is intentionally excluded unless a trusted approval flow supplies
`context.userConfirmed == true`. The model cannot set that field through tool
arguments, and the adapter does not manufacture it.

## Execution observers

The PEP accepts optional `ExecutionObserver` implementations. Observers
receive the PDP decision, including denials, and the eventual execution
outcome. They do not make authorization decisions and cannot replace the PEP's
enforcement boundary.

Decision-observer failures prevent execution. Outcome-observer failures are
surfaced to the caller; the protected operation may already have completed.
Callers should therefore use the action's `callId` when correlating evidence
and execution records.

This is the extension point for future identity, provenance, and audit
integrations. The Bindable Gate adapter is intentionally not included here:
its current `Gate.before()` lifecycle also participates in authorization, so
it must be assessed separately before it can safely act as an observer beside
OPA.

## Trust boundary and remaining Devo work

This PEP protects GitHub operations routed through Coda's support and coding
agents. It does **not** provide global protection for the Devo MCP endpoint.

Devo currently registers GitHub handlers that call the GitHub API directly.
Host and Origin allowlists are request-origin controls, not caller
authentication or per-tool authorization. A client that can reach Devo's MCP
endpoint can bypass Coda's PEP and invoke the published GitHub tools directly.

Before Devo is exposed to additional clients or networks, add a server-side
PEP at Devo's tool-execution boundary. That work must include authenticated
caller identity; a caller-supplied client label alone is not trustworthy. The
server-side PEP should ask the PDP before forwarding each protected tool call
and fail closed on PDP errors or denials.

The Coda-side PEP remains useful for agent-specific authorization and future
approval/evidence integrations. Server-side enforcement is the resource
boundary that protects the GitHub credentials for every MCP client.
