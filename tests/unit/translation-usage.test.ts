import { describe, expect, it, vi } from 'vitest';
import { readReportedUsage } from '../../src/providers/usage';
import { translateOpenAICompatible } from '../../src/providers/openai-compatible';
import {
  TranslationUsageLedger,
  loadTranslationUsage,
  USAGE_STORAGE_KEY,
} from '../../src/storage/translation-usage';

const endpoint = 'https://openrouter.ai/api/v1/chat/completions';
const blocks = [{ id: 'b1', context: '', segments: [{ id: 's1', text: 'Hello world.' }] }];
const config = { providerId: 'openrouter' as const, endpoint, model: 'fixture' };
const report = (usage: object) => readReportedUsage({ usage });
const response = (usage: object, content = 'invalid', finish_reason = 'stop') =>
  Response.json({ choices: [{ finish_reason, message: { content } }], usage });

describe('reported translation usage', () => {
  it('keeps absent distinct from zero and does not add reasoning or cached tokens twice', () => {
    expect(report({})).toEqual({});
    expect(report({ prompt_tokens: 0, completion_tokens: 0, cost: 0 })).toEqual({
      input: 0,
      output: 0,
      total: 0,
    });
    expect(
      report({
        prompt_tokens: 19,
        completion_tokens: 7,
        total_tokens: 26,
        prompt_tokens_details: { cached_tokens: 5 },
        completion_tokens_details: { reasoning_tokens: 2 },
        cost: 0.00031,
        cost_details: { upstream_inference_cost: 5 },
      }),
    ).toEqual({ input: 19, output: 7, total: 26 });
    expect(report({ total_tokens: 12 })).toEqual({ total: 12 });
    expect(report({ prompt_tokens: 8, completion_tokens: -3, cost: NaN })).toEqual({ input: 8 });
    expect(report({ cost_details: { upstream_inference_cost: 0.2 } })).toEqual({});
    expect(report({ cost: 0.01, cost_currency: 'cny' })).toEqual({});
    expect(report({ cost: { amount: 0.01, currency: 'EUR' } })).toEqual({});
  });
  it('accounts once per HTTP call, including malformed, repaired and truncated completions', async () => {
    const onUsage = vi.fn();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response({ total_tokens: 10 }))
      .mockResolvedValueOnce(
        response(
          { total_tokens: 20, cost: 0.001 },
          JSON.stringify({ translations: [{ id: 's1', text: '你好。' }] }),
        ),
      )
      .mockResolvedValueOnce(response({ total_tokens: 188 }, 'partial', 'length'))
      .mockResolvedValueOnce(
        Response.json({ error: 'rate limited', usage: { prompt_tokens: 6 } }, { status: 429 }),
      )
      .mockRejectedValueOnce(new TypeError('offline'));
    expect(
      (await translateOpenAICompatible(config, blocks, 'zh-CN', '', { fetchImpl, onUsage }))
        .failedIds,
    ).toEqual([]);
    for (const code of ['OUTPUT_TRUNCATED', 'RATE_LIMITED', 'NETWORK_ERROR']) {
      await expect(
        translateOpenAICompatible(config, blocks, 'zh-CN', '', { fetchImpl, onUsage }),
      ).rejects.toMatchObject({ code });
    }
    await expect(
      translateOpenAICompatible(config, blocks, 'zh-CN', '', {
        fetchImpl,
        onUsage,
        signal: AbortSignal.abort(),
      }),
    ).rejects.toThrow();
    expect(onUsage.mock.calls.map(([usage]) => usage)).toEqual([
      { total: 10 },
      { total: 20 },
      { total: 188 },
      { input: 6 },
      {},
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(5);
  });
  it('adds concurrent token reports to existing local totals and writes only token statistics', async () => {
    const previousTokens = {
      requests: 2,
      input: { value: 11, reported: 1 },
      output: { value: 5, reported: 1 },
      total: { value: 16, reported: 1 },
    };
    let values: Record<string, unknown> = {
      [USAGE_STORAGE_KEY]: {
        openrouter: { ...previousTokens, costs: { USD: 0.2 }, costReports: 1 },
      },
    };
    const storage = {
      get: async () => structuredClone(values),
      set: async (data: Record<string, unknown>) => {
        values = structuredClone(data);
      },
    };
    expect(await loadTranslationUsage(storage)).toEqual({ openrouter: previousTokens });
    const ledger = new TranslationUsageLedger(storage);
    await Promise.all([
      ledger.record(
        'openrouter',
        report({ prompt_tokens: 3, completion_tokens: 4, cost: 0.00001 }),
      ),
      ledger.record('openrouter', {}),
      ledger.record('custom', report({ cost: { value: 2, currency: 'CNY' } })),
      ledger.record('custom', report({ cost: { amount: 1, currency: 'USD' } })),
    ]);
    await new TranslationUsageLedger(storage).record(
      'openrouter',
      report({ total_tokens: 8, cost: 0 }),
    );
    expect(Object.keys(values)).toEqual([USAGE_STORAGE_KEY]);
    const expected = {
      openrouter: {
        requests: 5,
        input: { value: 14, reported: 2 },
        output: { value: 9, reported: 2 },
        total: { value: 31, reported: 3 },
      },
      custom: {
        requests: 2,
        input: { value: 0, reported: 0 },
        output: { value: 0, reported: 0 },
        total: { value: 0, reported: 0 },
      },
    };
    expect(values[USAGE_STORAGE_KEY]).toEqual(expected);
    expect(await loadTranslationUsage(storage)).toEqual(expected);
  });
});
