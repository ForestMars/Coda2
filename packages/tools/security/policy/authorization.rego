package coda

# Deny every action unless an explicit rule allows it.
default allow := false

# Example only: replace this repository with one your organization controls.
allow if {
  input.action.tool == "github.create_issue"
  input.action.params.repository == "your-org/your-repo"
}
