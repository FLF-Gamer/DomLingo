export interface ReportedUsage {
  input?: number;
  output?: number;
  total?: number;
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tokens(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function readReportedUsage(payload: unknown): ReportedUsage {
  if (!object(payload) || !object(payload.usage)) return {};
  const usage = payload.usage;
  const input = tokens(usage.prompt_tokens);
  const output = tokens(usage.completion_tokens);
  const total =
    tokens(usage.total_tokens) ??
    (input !== undefined && output !== undefined ? tokens(input + output) : undefined);
  return {
    ...(input !== undefined ? { input } : {}),
    ...(output !== undefined ? { output } : {}),
    ...(total !== undefined ? { total } : {}),
  };
}
