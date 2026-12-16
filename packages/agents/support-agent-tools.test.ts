import { expect, test } from 'bun:test';
import {
  buildSupportToolSet,
  getModelInputSchema,
  isCurrentDayQuestion,
} from './support-agent';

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

test('exposes Devo day.get as an AI SDK tool and forwards its result', async () => {
  const manifest = [
    {
      name: 'day.get',
      description: 'Returns the current day of the week',
      inputSchema: {
        type: 'object',
        properties: {
          timezone: {
            type: 'string',
            description: 'IANA timezone of the calling client',
          },
        },
        required: ['timezone'],
        additionalProperties: false,
      },
    },
  ];
  let dispatched: unknown[] = [];

  const modelSchema = getModelInputSchema(manifest[0] as any);
  expect(modelSchema.properties).toEqual({});
  expect(modelSchema.required).toBeUndefined();

  const toolSet = buildSupportToolSet(manifest, async (name, input) => {
    dispatched = [name, input];
    return { day: 'Tuesday', text: 'Today is Tuesday' };
  });

  const dayGet = toolSet['day.get'] as any;
  expect(dayGet.inputSchema).toBeDefined();
  await expect(dayGet.execute({})).resolves.toEqual({
    day: 'Tuesday',
    text: 'Today is Tuesday',
  });
  expect(dispatched).toEqual(['day.get', {}]);
});

test('recognizes current weekday questions without routing unrelated mentions of today', () => {
  expect(isCurrentDayQuestion('what day is it today?')).toBe(true);
  expect(isCurrentDayQuestion('What day of the week is it?')).toBe(true);
  expect(isCurrentDayQuestion('Can we discuss the ticket today?')).toBe(false);
});
