import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

export interface DevoToolDefinition {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

export interface DevoClientPort {
  connect(): Promise<void>;
  listTools(): Promise<{ tools: DevoToolDefinition[] }>;
  callTool(params: {
    name: string;
    arguments: Record<string, unknown>;
  }): Promise<{
    isError?: boolean;
    structuredContent?: unknown;
    content?: Array<{ type: string; text?: string }>;
  }>;
  close(): Promise<void>;
}

export type DevoClientFactory = (endpoint: URL) => DevoClientPort;

function createMcpClient(endpoint: URL): DevoClientPort {
  const client = new Client({ name: "coda2", version: "0.0.3" });
  const transport = new StreamableHTTPClientTransport(endpoint);

  return {
    connect: async () => {
      await client.connect(transport);
    },
    listTools: async () => {
      const result = await client.listTools();
      return { tools: result.tools as unknown as DevoToolDefinition[] };
    },
    callTool: async (params) => {
      const result = await client.callTool(params);
      return result as unknown as Awaited<ReturnType<DevoClientPort["callTool"]>>;
    },
    close: async () => {
      await client.close();
    },
  };
}

function resultText(result: {
  content?: Array<{ type: string; text?: string }>;
}): string {
  return (result.content ?? [])
    .filter((item) => item.type === "text" && typeof item.text === "string")
    .map((item) => item.text)
    .join("\n");
}

function decodeToolResult(result: {
  structuredContent?: unknown;
  content?: Array<{ type: string; text?: string }>;
}): unknown {
  if (
    result.structuredContent !== undefined &&
    result.structuredContent !== null
  ) {
    return result.structuredContent;
  }

  const text = resultText(result);
  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * A lazy, process-local MCP client for Devo's shared Streamable HTTP toolserver.
 * It discovers the server catalog once per connection and never retries a tool
 * call automatically, since a retry could repeat a side effect.
 */
export class DevoToolServerClient {
  private connection?: Promise<{
    client: DevoClientPort;
    tools: Map<string, DevoToolDefinition>;
  }>;

  constructor(
    private readonly endpointValue =
      process.env.TOOLSERVER_URL ?? "",
    private readonly clientFactory: DevoClientFactory = createMcpClient,
  ) {}

  private async getConnection() {
    if (!this.connection) {
      this.connection = (async () => {
        const endpointValue = this.endpointValue.trim();
        if (!endpointValue) {
          throw new Error(
            "TOOLSERVER_URL is not configured. Run `devo add toolserver` in the Coda2 project and start the Devo services.",
          );
        }

        let endpoint: URL;
        try {
          endpoint = new URL(endpointValue);
        } catch {
          throw new Error(
            `TOOLSERVER_URL must be an absolute HTTP(S) URL; received "${endpointValue}".`,
          );
        }
        if (endpoint.protocol !== "http:" && endpoint.protocol !== "https:") {
          throw new Error("TOOLSERVER_URL must use HTTP or HTTPS.");
        }

        const client = this.clientFactory(endpoint);
        try {
          await client.connect();
          const catalog = await client.listTools();
          const tools = new Map<string, DevoToolDefinition>();

          for (const tool of catalog.tools) {
            if (!tool.name || !tool.inputSchema) {
              throw new Error(
                "Devo returned a tool without a name or inputSchema.",
              );
            }
            if (tools.has(tool.name)) {
              throw new Error(
                `Devo returned duplicate MCP tool name "${tool.name}".`,
              );
            }
            tools.set(tool.name, tool);
          }

          return { client, tools };
        } catch (error) {
          await client.close().catch(() => undefined);
          throw new Error(
            `Could not initialize the Devo MCP toolserver at ${endpoint.href}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      })();
    }

    try {
      return await this.connection;
    } catch (error) {
      this.connection = undefined;
      throw error;
    }
  }

  async listTools(): Promise<DevoToolDefinition[]> {
    const { tools } = await this.getConnection();
    return [...tools.values()];
  }

  async callTool(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<unknown> {
    const { client, tools } = await this.getConnection();
    if (!tools.has(name)) {
      throw new Error(
        `Devo MCP tool "${name}" is not present in the discovered catalog.`,
      );
    }

    let result;
    try {
      result = await client.callTool({ name, arguments: args });
    } catch (error) {
      // Clear a potentially broken transport, but never repeat the call.
      this.connection = undefined;
      await client.close().catch(() => undefined);
      throw error;
    }

    if (result.isError) {
      const detail = resultText(result);
      throw new Error(
        detail
          ? `Devo MCP tool "${name}" failed: ${detail}`
          : `Devo MCP tool "${name}" returned an MCP error.`,
      );
    }

    return decodeToolResult(result);
  }

  async close(): Promise<void> {
    const connection = this.connection;
    this.connection = undefined;
    if (!connection) return;

    try {
      const { client } = await connection;
      await client.close();
    } catch {
      // A connection that failed to initialize has already been closed.
    }
  }
}

const defaultDevoClient = new DevoToolServerClient();

export function listDevoTools(): Promise<DevoToolDefinition[]> {
  return defaultDevoClient.listTools();
}

export function callDevoTool(
  name: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  return defaultDevoClient.callTool(name, args);
}

export async function closeDevoToolServerConnection(): Promise<void> {
  await defaultDevoClient.close();
}
