import { describe, expect, it } from 'vitest';
import { compactTranslationBatch } from '../../src/translation/compact-batch';
import { buildTranslationBatches } from '../../src/translation/batching';
import { buildTranslationMessages } from '../../src/translation/prompt';

describe('provider-facing translation batches', () => {
  const session = 'f04a8b16c3fb4d49855c5a828a2d88b1';
  const text = 'This paragraph explains how the browser renders a document. '.repeat(10).trim();
  const prose = Array.from({ length: 12 }, (_, index) => {
    const paragraph = `Paragraph ${index + 1}. ${text}`;
    return {
      id: `${session}:block:${index + 1}`,
      context: paragraph,
      segments: [{ id: `${session}:source:${index + 1}`, text: paragraph }],
    };
  });
  it('sends a simple paragraph once, so more complete paragraphs fit without changing limits', () => {
    const batches = buildTranslationBatches(prose, 2_000);
    expect(batches).toHaveLength(4);
    for (const batch of batches) {
      const compact = compactTranslationBatch(batch);
      expect(compact.blocks.every(({ context }) => context === '')).toBe(true);
      const request = buildTranslationMessages({
        targetLanguage: 'zh-CN',
        blocks: compact.blocks,
      })[1]!.content;
      for (const block of batch) {
        expect(request.split(block.segments[0]!.text)).toHaveLength(2);
      }
      expect(request).not.toContain(session);
    }
    expect(
      compactTranslationBatch([
        { ...prose[0]!, context: text, segments: [{ id: 'a', text: text.replace(' ', '\n') }] },
      ]).blocks[0]!.context,
    ).toBe('');
  });
  it('preserves meaningful context, original text, and original IDs on success and failure', () => {
    const context = 'Use array.map to process each item.';
    const batch = compactTranslationBatch([
      {
        id: 'group',
        context,
        segments: [
          { id: 'original-left', text: 'Use' },
          { id: 'original-right', text: 'to process each item.' },
        ],
      },
    ]);
    expect(batch.blocks).toEqual([
      {
        id: 'b1',
        context,
        segments: [
          { id: 's1', text: 'Use' },
          { id: 's2', text: 'to process each item.' },
        ],
      },
    ]);
    expect(
      batch.restore({
        translations: [{ id: 's2', text: '处理每一项。' }],
        failedIds: ['s1'],
        failures: [{ id: 's1', reason: 'MISSING_ID' }],
      }),
    ).toEqual({
      translations: [{ id: 'original-right', text: '处理每一项。' }],
      failedIds: ['original-left'],
      failures: [{ id: 'original-left', reason: 'MISSING_ID' }],
    });
    expect(compactTranslationBatch([{ ...prose[0]!, context }]).blocks[0]!.context).toBe(context);
  });
});
