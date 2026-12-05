export function objectArgs(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

export function requiredString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key]
  if (typeof value !== "string" || value.trim() === "") return undefined
  return value
}

export function optionalNumber(args: Record<string, unknown>, key: string): number | undefined {
  const value = args[key]
  if (value === undefined) return undefined
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined
  return value
}
