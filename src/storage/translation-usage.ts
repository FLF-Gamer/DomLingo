import type { ReportedUsage } from '../providers/usage';
import type { ProviderPresetId } from '../providers/types';

export const USAGE_STORAGE_KEY = 'domlingo.translationUsage.v1';
const TOKEN_FIELDS = ['input', 'output', 'total'] as const;
export interface TokenTally {
  value: number;
  reported: number;
}
export interface UsageTotals {
  requests: number;
  input: TokenTally;
  output: TokenTally;
  total: TokenTally;
}
export type ProviderUsage = Partial<Record<ProviderPresetId, UsageTotals>>;
type UsageStorage = Pick<typeof chrome.storage.local, 'get' | 'set'>;

export function emptyUsage(): UsageTotals {
  return {
    requests: 0,
    input: { value: 0, reported: 0 },
    output: { value: 0, reported: 0 },
    total: { value: 0, reported: 0 },
  };
}

export function combineUsage(target: UsageTotals, entry: UsageTotals): UsageTotals {
  target.requests += entry.requests;
  for (const key of TOKEN_FIELDS) {
    target[key].value += entry[key].value;
    target[key].reported += entry[key].reported;
  }
  return target;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isTally(value: unknown): value is TokenTally {
  return (
    typeof value === 'object' &&
    value !== null &&
    'value' in value &&
    isCount(value.value) &&
    'reported' in value &&
    isCount(value.reported)
  );
}

export function readStoredTokenUsage(value: unknown): ProviderUsage {
  if (typeof value !== 'object' || value === null) return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, Partial<UsageTotals> | null>).flatMap(([id, row]) => {
      if (!row) return [];
      const { requests, input, output, total } = row;
      return isCount(requests) && isTally(input) && isTally(output) && isTally(total)
        ? [[id, { requests, input, output, total }]]
        : [];
    }),
  );
}

export async function loadTranslationUsage(
  storage: UsageStorage = chrome.storage.local,
): Promise<ProviderUsage> {
  const data = await storage.get(USAGE_STORAGE_KEY);
  return readStoredTokenUsage(data[USAGE_STORAGE_KEY]);
}

// The background worker is the sole writer, including requests from different tabs.
export class TranslationUsageLedger {
  private pending = Promise.resolve();
  constructor(private readonly storage: UsageStorage) {}

  record(provider: ProviderPresetId, usage: ReportedUsage): Promise<void> {
    const write = this.pending.then(async () => {
      const all = await loadTranslationUsage(this.storage);
      const entry = all[provider] ?? emptyUsage();
      entry.requests += 1;
      for (const key of TOKEN_FIELDS) {
        const value = usage[key];
        if (value !== undefined) {
          entry[key].value += value;
          entry[key].reported += 1;
        }
      }
      await this.storage.set({ [USAGE_STORAGE_KEY]: { ...all, [provider]: entry } });
    });
    this.pending = write.catch(() => undefined);
    return write;
  }
}
