import { expect, test } from 'bun:test';
import { tools as registry } from '@sup/tools';
import {
  buildSupportToolRegistry,
  buildSupportToolSet,
} from './support-agent';
import { filterToolsForAgent } from './agent-tool-registry';

test('adapts the Devo MCP inputSchema into an AI SDK tool and dispatches through its executor', async () => {
  const manifest = [
    {
      name: 'github.create_issue',
      description: 'Create an issue in the configured repository.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          body: { type: 'string' },
        },
        required: ['title'],
      },
    },
  ];
  const args = { title: 'test', body: 'this is just a test' };
  let received: unknown[] = [];

  const toolSet = buildSupportToolSet(manifest, async (name, input) => {
    received = [name, input];
    return { issue_number: 1, url: 'https://github.com/example/repo/issues/1' };
  });

  const createIssue = toolSet['github.create_issue'] as any;
  expect(createIssue.inputSchema).toBeDefined();
  await expect(createIssue.execute(args)).resolves.toEqual({
    issue_number: 1,
    url: 'https://github.com/example/repo/issues/1',
  });
  expect(received).toEqual(['github.create_issue', args]);
});

test('keeps day.get local while dispatching GitHub support tools through Devo', async () => {
  const allowedSupportTools = filterToolsForAgent(registry, 'support');
  const localTools = allowedSupportTools.filter((tool) => !tool.name.startsWith('github.'));
  const remoteTools = [
    {
      name: 'github.search_issues',
      description: 'Search issues in the configured repository.',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
      },
    },
  ];

  expect(localTools.map((tool) => tool.name)).toEqual(['day.get']);

  const dispatched: string[] = [];
  const toolSet = buildSupportToolRegistry(
    localTools,
    remoteTools,
    async (name) => {
      dispatched.push(`local:${name}`);
      return { day: 'Tuesday' };
    },
    async (name) => {
      dispatched.push(`devo:${name}`);
      return { issues: [] };
    },
  );

  await expect((toolSet['day.get'] as any).execute({})).resolves.toEqual({
    day: 'Tuesday',
  });
  await expect((toolSet['github.search_issues'] as any).execute({ query: 'login' })).resolves.toEqual({
    issues: [],
  });
  expect(dispatched).toEqual(['local:day.get', 'devo:github.search_issues']);
});
