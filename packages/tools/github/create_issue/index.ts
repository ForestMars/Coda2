/**
 * @file /packages/tools/github/create_issue/index.ts
 * @description Create GitHub issue.
 */

import { randomUUID } from "node:crypto";
import { executeWithAuthorization, getAuthorizationProvider } from "../../security";
import { resolveGitHubConfig } from "../config";

export interface CreateIssueParams {
  title: string;
  body?: string;
  labels?: string[];
}

export async function createIssue(params: CreateIssueParams) {
  const { title, body = "", labels = [] } = params;

  if (!title || title.trim() === "") {
    throw new Error(
      'title parameter is required. Please provide a brief title for the GitHub issue. Example: "Fix login bug" or "Add email validation"',
    );
  }

  const { token, owner, repo } = await resolveGitHubConfig();
  const action = {
    tool: "github.create_issue",
    params: {
      repository: `${owner}/${repo}`,
      title,
      body,
      labels,
    },
    callId: randomUUID(),
  };

  return executeWithAuthorization(action, getAuthorizationProvider(), async () => {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/issues`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ title, body, labels }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`GitHub API error ${res.status}: ${text}`);
    }

    const data = await res.json();
    return {
      issue_number: data.number,
      url: data.html_url,
    };
  });
}

/**
 * Agent entrypoint
 * The agent runner calls this function with tool arguments.
 */
export async function run(input: CreateIssueParams = {} as CreateIssueParams) {
  return await createIssue(input);
}
