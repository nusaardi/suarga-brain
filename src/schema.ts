// A small JSON Schema checker for the subset the contracts use. Responses are always validated locally,
// whether or not the provider enforces `strict` structured output.
export interface JsonSchema {
  type: "object" | "array" | "string" | "integer" | "number" | "boolean";
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: false;
  items?: JsonSchema;
  enum?: readonly (string | number)[];
  minItems?: number;
  maxItems?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  description?: string;
}

export function validate(schema: JsonSchema, value: unknown, path = "$", out: string[] = []): string[] {
  if (out.length > 30) return out;
  switch (schema.type) {
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        out.push(`${path}: expected object`);
        return out;
      }
      const o = value as Record<string, unknown>;
      for (const k of schema.required ?? []) if (!(k in o)) out.push(`${path}.${k}: missing`);
      for (const [k, v] of Object.entries(o)) {
        const sub = schema.properties?.[k];
        if (!sub) {
          if (schema.additionalProperties === false) out.push(`${path}.${k}: not allowed`);
          continue;
        }
        validate(sub, v, `${path}.${k}`, out);
      }
      return out;
    }
    case "array": {
      if (!Array.isArray(value)) {
        out.push(`${path}: expected array`);
        return out;
      }
      if (schema.minItems !== undefined && value.length < schema.minItems) out.push(`${path}: fewer than ${schema.minItems} items`);
      if (schema.maxItems !== undefined && value.length > schema.maxItems) out.push(`${path}: more than ${schema.maxItems} items`);
      if (schema.items) value.forEach((v, i) => validate(schema.items!, v, `${path}[${i}]`, out));
      return out;
    }
    case "string":
      if (typeof value !== "string") out.push(`${path}: expected string`);
      else if (schema.maxLength !== undefined && value.length > schema.maxLength) out.push(`${path}: longer than ${schema.maxLength}`);
      break;
    case "integer":
      if (typeof value !== "number" || !Number.isInteger(value)) out.push(`${path}: expected integer`);
      break;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) out.push(`${path}: expected number`);
      break;
    case "boolean":
      if (typeof value !== "boolean") out.push(`${path}: expected boolean`);
      break;
  }
  if (schema.enum && !schema.enum.includes(value as string | number)) out.push(`${path}: ${JSON.stringify(value)} is not one of the allowed values`);
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) out.push(`${path}: below ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) out.push(`${path}: above ${schema.maximum}`);
  }
  return out;
}

/** Strip keys some providers reject in strict mode (descriptions are kept; numeric bounds are checked locally). */
export function wireSchema(s: JsonSchema): JsonSchema {
  const { minimum: _a, maximum: _b, maxLength: _c, minItems: _d, maxItems: _e, ...rest } = s;
  const out: JsonSchema = { ...rest };
  if (s.properties) out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, wireSchema(v)]));
  if (s.items) out.items = wireSchema(s.items);
  return out;
}
