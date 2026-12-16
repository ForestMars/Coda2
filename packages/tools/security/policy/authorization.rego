package coda

# Deny every action unless an explicit rule allows it.
default allow := false

# Replace this example with a repository your organization controls.
example_repository := "your-org/your-repo"

# Baseline example: support and coding agents may create, search, and comment
# within the one explicitly configured repository. The tool-level PEP still
# consults this rule for each operation.
allow if {
  input.action.params.repository == example_repository
  input.action.context.enforcementPoint == "coda"
  input.action.context.agent in {"support", "coding"}
  input.action.tool in {
    "github.create_issue",
    "github.search_issues",
    "github.comment_issue",
  }
}

# Closing an issue is more destructive. Keep it denied unless a trusted
# approval workflow adds userConfirmed=true to the proposed action context.
# The current Coda adapter intentionally does not set this field.
allow if {
  input.action.params.repository == example_repository
  input.action.context.enforcementPoint == "coda"
  input.action.context.agent in {"support", "coding"}
  input.action.tool == "github.closes_issue"
  input.action.context.userConfirmed == true
}
