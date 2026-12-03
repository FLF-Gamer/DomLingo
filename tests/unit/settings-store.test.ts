import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_SYNCED_SETTINGS,
  loadSyncedSettings,
  saveSyncedSettings,
} from '../../src/storage/settings-store';

const state: Record<string, unknown> = {};

describe('synced settings structured output capability', () => {
  beforeEach(() => {
    for (const key of Object.keys(state)) delete state[key];
    vi.stubGlobal('chrome', {
      storage: {
        sync: {
          get: vi.fn(async (key: string) => ({ [key]: state[key] })),
          set: vi.fn(async (items: Record<string, unknown>) => Object.assign(state, items)),
        },
      },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('uses Prompt compatibility for settings saved before capability detection', async () => {
    state['domlingo.syncedSettings'] = {
      ...DEFAULT_SYNCED_SETTINGS,
      structuredOutputMode: undefined,
    };

    await expect(loadSyncedSettings()).resolves.toMatchObject({
      structuredOutputMode: 'prompt',
    });
  });

  it('persists a detected JSON Schema capability with ordinary synced settings', async () => {
    await saveSyncedSettings({
      ...DEFAULT_SYNCED_SETTINGS,
      providerId: 'openai',
      structuredOutputMode: 'json-schema',
    });

    await expect(loadSyncedSettings()).resolves.toMatchObject({
      providerId: 'openai',
      structuredOutputMode: 'json-schema',
    });
  });

  it('keeps a high concurrency setting without increasing the batch character limit', async () => {
    state['domlingo.syncedSettings'] = {
      ...DEFAULT_SYNCED_SETTINGS,
      concurrency: 99,
      batchCharacterLimit: 99_999,
    };

    await expect(loadSyncedSettings()).resolves.toMatchObject({
      concurrency: 99,
      batchCharacterLimit: 2_000,
    });
  });

  it('defaults to ten on a new install or when synced settings omit concurrency', async () => {
    expect((await loadSyncedSettings()).concurrency).toBe(10);
    state['domlingo.syncedSettings'] = { schemaVersion: 1, model: 'saved-model' };
    await expect(loadSyncedSettings()).resolves.toMatchObject({
      concurrency: 10,
      model: 'saved-model',
    });
  });

  it('keeps previously saved concurrency values without a ceiling', async () => {
    for (const concurrency of [1, 2, 3, 10, 17, 1_000_000]) {
      await saveSyncedSettings({ ...DEFAULT_SYNCED_SETTINGS, concurrency });
      expect((await loadSyncedSettings()).concurrency).toBe(concurrency);
    }
  });

  it.each([
    [0, 1],
    [-6, 1],
    [14.7, 14],
    [Infinity, 10],
    [NaN, 10],
  ])('normalizes an invalid or fractional setting %s to %s', async (value, expected) => {
    state['domlingo.syncedSettings'] = { ...DEFAULT_SYNCED_SETTINGS, concurrency: value };
    expect((await loadSyncedSettings()).concurrency).toBe(expected);
    await saveSyncedSettings({ ...DEFAULT_SYNCED_SETTINGS, concurrency: value });
    expect(state['domlingo.syncedSettings']).toMatchObject({ concurrency: expected });
  });

  it('migrates the legacy 4,000-character batch size for existing installs', async () => {
    state['domlingo.syncedSettings'] = {
      ...DEFAULT_SYNCED_SETTINGS,
      batchCharacterLimit: 4_000,
    };

    await expect(loadSyncedSettings()).resolves.toMatchObject({
      batchCharacterLimit: 2_000,
    });
  });
});
