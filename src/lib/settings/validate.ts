// Built-in validator for the schema subset the settings use (owner decision: no dependency):
// type, enum, minimum, maximum, pattern.
import type { SettingSpec } from "./schema";

/** Why a value was refused; translated as `settings.reason.<reason>`. */
export type InvalidReason = "type" | "enum" | "minimum" | "maximum" | "pattern";

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasType(value: unknown, type: SettingSpec["type"]): boolean {
  switch (type) {
    case "string":
      return typeof value === "string";
    case "boolean":
      return typeof value === "boolean";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "array":
      return Array.isArray(value);
    case "object":
      return isPlainObject(value);
  }
}

/** Null when `value` satisfies `spec`, else the first rule it breaks. */
export function validate(value: unknown, spec: SettingSpec): InvalidReason | null {
  if (!hasType(value, spec.type)) return "type";
  if (spec.enum && !spec.enum.some((allowed) => Object.is(allowed, value))) return "enum";
  if (typeof value === "number") {
    if (spec.minimum !== undefined && value < spec.minimum) return "minimum";
    if (spec.maximum !== undefined && value > spec.maximum) return "maximum";
  }
  if (
    typeof value === "string" &&
    spec.pattern !== undefined &&
    !new RegExp(spec.pattern, "u").test(value)
  ) {
    return "pattern";
  }
  return null;
}
