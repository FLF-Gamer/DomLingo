import type { TranslationBatchResult, TranslationBlock } from './types';

export function requestContext(block: TranslationBlock): string {
  const only = block.segments.length === 1 ? block.segments[0] : undefined;
  if (!only || !block.context) return block.context;
  return block.context === only.text || block.context === only.text.replace(/\s+/gu, ' ').trim()
    ? ''
    : block.context;
}

export function compactTranslationBatch(blocks: TranslationBlock[]) {
  const originalIds = new Map<string, string>();
  const compact = blocks.map((block, index) => ({
    id: `b${index + 1}`,
    context: requestContext(block),
    segments: block.segments.map(({ id, text }) => {
      const alias = `s${originalIds.size + 1}`;
      originalIds.set(alias, id);
      return { id: alias, text };
    }),
  }));
  // Only IDs validated against this batch reach the page or PDF reader.
  const restore = (result: TranslationBatchResult): TranslationBatchResult => ({
    translations: result.translations.map(({ id, text }) => ({ id: originalIds.get(id)!, text })),
    failedIds: result.failedIds.map((id) => originalIds.get(id)!),
    failures: result.failures.map(({ id, reason }) => ({ id: originalIds.get(id)!, reason })),
  });
  return { blocks: compact, restore };
}
