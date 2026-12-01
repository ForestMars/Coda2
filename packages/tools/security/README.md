# Tool authorization

Coda owns the policy enforcement point (PEP). The PEP asks a policy decision
provider for an allow/deny decision and invokes the protected tool only after
an affirmative decision.

## OPA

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
      "callId": "..."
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
