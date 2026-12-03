import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TranslationUsage } from '../../src/entrypoints/popup/TranslationUsage';
import { USAGE_STORAGE_KEY, type ProviderUsage } from '../../src/storage/translation-usage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function showUsage(saved: ProviderUsage) {
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: async () => ({ [USAGE_STORAGE_KEY]: saved }),
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    },
  });
  render(<TranslationUsage />);
  return within(await screen.findByLabelText('累计 Token 用量'));
}

it.each([
  [9_999, '9,999'],
  [10_000, '1万'],
  [39_600, '3.96万'],
  [99_999_999, '1亿'],
  [100_000_000, '1亿'],
  [1_469_135_780, '14.7亿'],
  [1_000_000_000_000, '1万亿'],
] as const)('shows %i as %s without losing the exact token count', async (value, label) => {
  const tally = { value, reported: 1 };
  const summary = await showUsage({
    ollama: { requests: 1, input: tally, output: { value: 0, reported: 1 }, total: tally },
  });
  fireEvent.click(screen.getByText('按服务查看'));
  const service = within(screen.getByLabelText('Ollama Token 用量'));
  for (const stats of [summary, service]) {
    const total = stats.getAllByRole('definition')[0]!;
    expect(total.textContent).toBe(label);
    if (value >= 10_000) {
      const number = within(total).getByTitle(`${value.toLocaleString('zh-CN')} Token`);
      expect(number).toHaveAttribute('value', String(value));
    }
  }
});

it('keeps partial coverage visible when the rounded request counts would look identical', async () => {
  const tally = { value: 120, reported: 32_559 };
  const summary = await showUsage({
    ollama: { requests: 32_560, input: tally, output: tally, total: tally },
  });
  expect(summary.getAllByText('1 次未返回')[0]).toHaveAttribute('title', '32,559/32,560 次已返回');
  expect(screen.getAllByTitle('32,560 次请求')[0]).toHaveTextContent('3.26万');
});

it('keeps a live token update ahead of a stale initial read and unsubscribes on close', async () => {
  let finishRead!: (snapshot: Record<string, unknown>) => void;
  const get = vi.fn(
    () =>
      new Promise<Record<string, unknown>>((resolve) => {
        finishRead = resolve;
      }),
  );
  type Listener = (changes: Record<string, chrome.storage.StorageChange>) => void;
  const onChanged = { addListener: vi.fn<(listener: Listener) => void>(), removeListener: vi.fn() };
  vi.stubGlobal('chrome', { storage: { local: { get, onChanged } } });
  const { unmount } = render(<TranslationUsage />);
  const [onChange] = onChanged.addListener.mock.calls[0]!;
  const saved = {
    ollama: {
      requests: 1,
      input: { value: 0, reported: 1 },
      output: { value: 0, reported: 0 },
      total: { value: 80, reported: 1 },
    },
  };
  act(() => onChange({ [USAGE_STORAGE_KEY]: { newValue: saved } }));
  await act(async () => finishRead({}));
  const totals = within(screen.getByLabelText('累计 Token 用量'));
  expect(totals.getAllByRole('definition').map((element) => element.textContent)).toEqual([
    '80',
    '0',
    '未返回',
  ]);
  expect(get).toHaveBeenCalledTimes(1);
  unmount();
  expect(onChanged.removeListener).toHaveBeenCalledWith(onChange);
});
