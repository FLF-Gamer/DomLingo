export const TRANSLATION_CONCURRENCY = { min: 1, default: 10 } as const;

export function normalizeTranslationConcurrency(
  value: unknown,
  fallback: number = TRANSLATION_CONCURRENCY.default,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(TRANSLATION_CONCURRENCY.min, Math.floor(value));
}
