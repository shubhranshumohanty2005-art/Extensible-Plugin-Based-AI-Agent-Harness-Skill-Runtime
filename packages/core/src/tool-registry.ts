import type { JsonSchemaObject, JsonSchemaProperty, McpToolDefinition, RegisteredTool } from './types.js';

function validatePropertyValue(key: string, value: unknown, schema: JsonSchemaProperty): string | null {
  if (schema.enum && !schema.enum.includes(value)) {
    return `Field '${key}' must be one of: ${schema.enum.map(String).join(', ')}`;
  }

  switch (schema.type) {
    case 'string':
      if (typeof value !== 'string') return `Field '${key}' must be a string`;
      break;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return `Field '${key}' must be a number`;
      break;
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) return `Field '${key}' must be an integer`;
      break;
    case 'boolean':
      if (typeof value !== 'boolean') return `Field '${key}' must be a boolean`;
      break;
    case 'array':
      if (!Array.isArray(value)) return `Field '${key}' must be an array`;
      break;
    case 'object':
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return `Field '${key}' must be an object`;
      }
      break;
    default:
      break;
  }

  return null;
}

function validateAgainstJsonSchema(args: unknown, schema: JsonSchemaObject): Record<string, unknown> {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    throw new Error('Tool arguments must be a JSON object');
  }

  const obj = args as Record<string, unknown>;
  const required = schema.required ?? [];
  for (const field of required) {
    if (obj[field] === undefined) {
      throw new Error(`Missing required argument: '${field}'`);
    }
  }

  const props = schema.properties ?? {};
  for (const [key, val] of Object.entries(obj)) {
    const propSchema = props[key];
    if (!propSchema) {
      if (schema.additionalProperties === false) {
        throw new Error(`Unexpected argument: '${key}'`);
      }
      continue;
    }
    if (val === undefined) continue;
    const err = validatePropertyValue(key, val, propSchema);
    if (err) throw new Error(err);
  }

  return obj;
}

export class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();

  register(tool: RegisteredTool): void {
    this.tools.set(tool.name, tool);
  }

  unregister(name: string): boolean {
    return this.tools.delete(name);
  }

  unregisterByPlugin(pluginName: string): number {
    let removed = 0;
    for (const [name, tool] of this.tools.entries()) {
      if (tool.pluginName === pluginName) {
        this.tools.delete(name);
        removed += 1;
      }
    }
    return removed;
  }

  get(name: string): RegisteredTool | undefined {
    return this.tools.get(name);
  }

  list(): RegisteredTool[] {
    return Array.from(this.tools.values());
  }

  validateArgs(toolName: string, rawArgs: unknown): Record<string, unknown> {
    const tool = this.tools.get(toolName);
    if (!tool) {
      throw new Error(`Unknown tool: ${toolName}`);
    }

    if (tool.zodSchema) {
      return tool.zodSchema.parse(rawArgs);
    }
    return validateAgainstJsonSchema(rawArgs, tool.inputSchema);
  }

  toMcpTools(filterNames?: Set<string>): McpToolDefinition[] {
    const all = this.list();
    return all
      .filter((t) => !filterNames || filterNames.has(t.name))
      .map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      }));
  }
}
