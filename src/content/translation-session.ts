import type {
  CancelSessionMessage,
  ContentTranslationOptions,
  PageTranslationFailureCode,
  PageTranslationFailureDetails,
  PageTranslationStatus,
  TranslateBatchMessage,
  TranslateBatchResponse,
} from '../messaging/protocol';
import { buildTranslationBatches, mapWithConcurrency } from '../translation/batching';
import type { TranslationBlock } from '../translation/types';
import { detectMainContentAsync } from './main-content';
import { PageChangeMonitor, type PageChanges } from './page-changes';
import type { PageNavigation } from './page-lifecycle';
import {
  applyTranslations,
  collectPageSourcesAsync,
  collectSelectionSourcesAsync,
  currentRecordValue,
  recordCanTranslate,
  restoreOriginals,
  type CollectedPageSources,
  type SourceRecord,
} from './source-collector';

export type TranslationSessionOptions = ContentTranslationOptions;

const IDLE_STATUS: PageTranslationStatus = {
  state: 'idle',
  total: 0,
  translated: 0,
  failed: 0,
  failureDetails: {},
  message: '',
};

const FAILURE_LABELS: Record<PageTranslationFailureCode, string> = {
  AUTHENTICATION_FAILED: '认证失败',
  ENDPOINT_NOT_FOUND: '接口或模型不存在',
  INVALID_REQUEST: '请求被拒绝',
  INVALID_RESPONSE: '响应格式错误',
  NETWORK_ERROR: '网络错误',
  OUTPUT_TRUNCATED: '模型输出被截断',
  RATE_LIMITED: '服务限流',
  REQUEST_TIMEOUT: '请求超时',
  SERVER_ERROR: '服务端错误',
  SESSION_CANCELLED: '会话已取消',
  STALE_DOM: '页面节点已变化',
  MISSING_ID: '模型漏回 ID',
  DUPLICATE_ID: '模型返回重复 ID',
  INVALID_TEXT: '译文内容无效',
};

function buildFailureDetails(
  records: SourceRecord[],
  translations: ReadonlyMap<string, string>,
  processedSegmentIds: ReadonlySet<string>,
  segmentFailures: ReadonlyMap<string, PageTranslationFailureCode>,
  staleRecordIds: ReadonlySet<string>,
  includePending: boolean,
): PageTranslationFailureDetails {
  const details: PageTranslationFailureDetails = {};
  const recordsByTransaction = new Map<string, SourceRecord[]>();
  for (const record of records) {
    const transactionId = record.kind === 'text-node' ? record.blockId : record.id;
    const transaction = recordsByTransaction.get(transactionId) ?? [];
    transaction.push(record);
    recordsByTransaction.set(transactionId, transaction);
  }

  for (const record of records) {
    if (record.appliedValue !== undefined) continue;
    const transactionId = record.kind === 'text-node' ? record.blockId : record.id;
    const transaction = recordsByTransaction.get(transactionId) ?? [record];
    const processed = transaction.every((transactionRecord) =>
      transactionRecord.segments.every(
        (segment) => translations.has(segment.id) || processedSegmentIds.has(segment.id),
      ),
    );
    if (!processed && !includePending) continue;

    const reason = transaction.some((transactionRecord) => staleRecordIds.has(transactionRecord.id))
      ? 'STALE_DOM'
      : (transaction.flatMap((transactionRecord) =>
          transactionRecord.segments.flatMap((segment) => {
            const failure = segmentFailures.get(segment.id);
            return failure ? [failure] : [];
          }),
        )[0] ?? 'MISSING_ID');
    details[reason] = (details[reason] ?? 0) + 1;
  }
  return details;
}

function failureCount(details: PageTranslationFailureDetails): number {
  return Object.values(details).reduce((total, count) => total + (count ?? 0), 0);
}

function formatFailureDetails(details: PageTranslationFailureDetails): string {
  return Object.entries(details)
    .filter((entry): entry is [PageTranslationFailureCode, number] => (entry[1] ?? 0) > 0)
    .map(([code, count]) => `${FAILURE_LABELS[code]} ${count}`)
    .join('、');
}

function createSessionId(): string {
  // getRandomValues is also available on HTTP pages, where randomUUID may be missing.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (value) =>
    value.toString(16).padStart(2, '0'),
  ).join('');
}

function blockShape(block: TranslationBlock): string {
  return JSON.stringify([block.context, block.segments.map(({ text }) => text)]);
}

const MAX_REUSABLE_BLOCKS = 64;
const MAX_REUSABLE_BLOCK_CHARACTERS = 16_000;

export class PageTranslationSession {
  private status: PageTranslationStatus = { ...IDLE_STATUS };
  private root: HTMLElement | undefined;
  private records: SourceRecord[] = [];
  private restoreHistory: SourceRecord[] = [];
  private blocks: TranslationBlock[] = [];
  private sessionId = '';
  private generation = 0;
  private scope: 'page' | 'selection' | undefined;
  private lastOptions: TranslationSessionOptions | undefined;
  private readonly translations = new Map<string, string>();
  private readonly processedSegmentIds = new Set<string>();
  private readonly segmentFailures = new Map<string, PageTranslationFailureCode>();
  private readonly staleRecordIds = new Set<string>();
  private known = new WeakMap<Node, Map<string, SourceRecord>>();
  private changes: PageChangeMonitor | undefined;
  private readonly reusableBlocks = new Map<string, string[]>();
  private readonly prunedBlocks = new WeakSet<TranslationBlock>();
  private incrementalWork = false;

  constructor(
    private readonly document: Document,
    private readonly onStatusChange: (status: PageTranslationStatus) => void = () => undefined,
    private readonly checkRoute: () => void = () => undefined,
  ) {}

  getStatus(): PageTranslationStatus {
    return {
      ...this.status,
      failureDetails: { ...this.status.failureDetails },
      ...(this.changes ? { watchingChanges: true } : {}),
    };
  }

  private setStatus(status: PageTranslationStatus): void {
    this.status = status;
    this.onStatusChange(this.getStatus());
    if (status.state !== 'scanning' && status.state !== 'translating') this.changes?.wake();
  }

  start(options: TranslationSessionOptions): void {
    if (this.scope === 'selection') this.restore();
    if (
      this.scope === 'page' &&
      !this.changes &&
      this.status.state === 'stopped' &&
      options.dynamicTranslationEnabled &&
      this.root?.isConnected
    ) {
      this.lastOptions = options;
      const watcher = this.watch(this.root);
      this.interruptPageWork();
      watcher.rescan();
      return;
    }
    this.startRun(options);
  }

  startSelection(options: TranslationSessionOptions): void {
    if (this.status.state === 'scanning' || this.status.state === 'translating') return;
    const selection = this.document.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      this.setStatus({
        ...this.status,
        state: 'error',
        message: '请先在网页正文中选中需要翻译的英文内容，再右键翻译。',
      });
      return;
    }
    const range = selection.getRangeAt(0).cloneRange();
    this.startRun(options, range);
    // The snapshot belongs to this request; leave the next right click free to choose page mode.
    selection.removeAllRanges();
  }

  private startRun(options: TranslationSessionOptions, selectionRange?: Range): void {
    if (this.status.state === 'scanning' || this.status.state === 'translating') return;
    if (
      !selectionRange &&
      (this.restoreHistory.length > 0 ||
        this.records.some((record) => record.appliedValue !== undefined))
    ) {
      this.setStatus({
        ...this.status,
        state: 'completed',
        message: '当前页面已有整页译文，可先恢复原文后重新翻译。',
      });
      return;
    }

    this.scope = selectionRange ? 'selection' : 'page';
    this.unwatch();
    this.lastOptions = options;
    const expectedGeneration = this.generation + 1;
    void this.run(options, selectionRange).catch(() => {
      if (this.generation !== expectedGeneration) return;
      this.setStatus({
        ...this.status,
        state: 'error',
        message: '翻译过程中发生错误，页面中已完成的内容保持不变。',
      });
    });
  }

  stop(): PageTranslationStatus {
    const wasWatching = Boolean(this.changes);
    this.unwatch();
    if (!wasWatching && this.status.state !== 'scanning' && this.status.state !== 'translating') {
      return this.getStatus();
    }

    const cancelledSessionId = this.sessionId;
    this.generation += 1;
    const remaining = this.records.filter((record) => record.appliedValue === undefined).length;
    const newlyCancelled = Math.max(0, remaining - this.status.failed);
    this.setStatus({
      ...this.status,
      state: 'stopped',
      failed: remaining,
      failureDetails: {
        ...this.status.failureDetails,
        ...(newlyCancelled > 0 ? { SESSION_CANCELLED: newlyCancelled } : {}),
      },
      message: '已停止翻译，已完成的译文仍保留在页面中。',
    });
    if (cancelledSessionId) this.cancelBackgroundSession(cancelledSessionId);
    return this.getStatus();
  }

  invalidateForNavigation(): PageTranslationStatus {
    this.unwatch();
    if (
      this.status.state === 'idle' ||
      (this.status.state === 'stopped' && this.records.length === 0 && !this.sessionId)
    ) {
      return this.getStatus();
    }

    const cancelledSessionId = this.sessionId;
    this.generation += 1;
    if (cancelledSessionId) this.cancelBackgroundSession(cancelledSessionId);
    this.root = undefined;
    this.records = [];
    this.restoreHistory = [];
    this.blocks = [];
    this.clearTracking();
    this.sessionId = '';
    this.scope = undefined;
    this.setStatus({
      ...IDLE_STATUS,
      state: 'stopped',
      message: '页面已导航，旧翻译会话已停止。请重新点击翻译当前页面。',
    });
    return this.getStatus();
  }

  restore(): PageTranslationStatus {
    this.unwatch();
    const cancelledSessionId = this.sessionId;
    this.generation += 1;
    if (cancelledSessionId) this.cancelBackgroundSession(cancelledSessionId);

    // Later selections can translate another slice of the same Text node. Undo them in reverse.
    restoreOriginals(
      this.document.documentElement,
      [...this.restoreHistory, ...this.records].reverse(),
    );
    this.root = undefined;
    this.records = [];
    this.restoreHistory = [];
    this.blocks = [];
    this.clearTracking();
    this.sessionId = '';
    this.scope = undefined;
    this.setStatus({ ...IDLE_STATUS, message: '已恢复本次会话修改的原文。' });
    return this.getStatus();
  }

  retryFailed(options = this.lastOptions): PageTranslationStatus {
    if (this.status.state === 'scanning' || this.status.state === 'translating') {
      return this.getStatus();
    }
    if (!options || !this.root || this.records.length === 0 || this.blocks.length === 0) {
      return this.getStatus();
    }

    const failedRecords = this.records.filter((record) => record.appliedValue === undefined);
    if (failedRecords.length === 0) return this.getStatus();

    const failedSegmentIds = new Set(
      failedRecords.flatMap((record) =>
        record.segments.flatMap((segment) =>
          this.translations.has(segment.id) ? [] : [segment.id],
        ),
      ),
    );
    const retryBlocks = this.blocks.flatMap((block) => {
      const segments = block.segments.filter((segment) => failedSegmentIds.has(segment.id));
      return segments.length > 0 ? [{ ...block, segments }] : [];
    });
    if (retryBlocks.length === 0) return this.getStatus();

    this.lastOptions = options;
    this.generation += 1;
    const generation = this.generation;
    this.sessionId = createSessionId();
    this.setStatus({
      ...this.status,
      state: 'translating',
      failed: 0,
      failureDetails: {},
      message: `正在重试 ${failedRecords.length} 个失败节点…`,
    });
    void this.translateBlocks(retryBlocks, options, generation).catch(() => {
      if (this.generation !== generation) return;
      this.setStatus({
        ...this.status,
        state: 'error',
        message: '重试失败内容时发生错误，页面中已完成的译文保持不变。',
      });
    });
    return this.getStatus();
  }

  private cancelBackgroundSession(sessionId: string): void {
    const message: CancelSessionMessage = { version: 1, type: 'CANCEL_SESSION', sessionId };
    void chrome.runtime.sendMessage(message).catch(() => undefined);
  }

  private clearTracking(): void {
    this.known = new WeakMap();
    this.translations.clear();
    this.processedSegmentIds.clear();
    this.segmentFailures.clear();
    this.staleRecordIds.clear();
  }

  private remember(records: SourceRecord[]): void {
    for (const record of records) {
      const fields = this.known.get(record.target) ?? new Map<string, SourceRecord>();
      fields.set(record.attribute ?? '', record);
      this.known.set(record.target, fields);
    }
  }

  private isKnown = (target: Node, value: string | null, field = ''): boolean => {
    const record = this.known.get(target)?.get(field);
    return !!record && value === (record.appliedValue ?? record.originalValue);
  };

  private saveReusableBlock(block: TranslationBlock): void {
    if (!this.changes || this.prunedBlocks.has(block)) return;
    const values: string[] = [];
    for (const { id } of block.segments) {
      const text = this.translations.get(id);
      if (text === undefined) return;
      values.push(text);
    }
    const key = blockShape(block);
    if (
      key.length + values.reduce((n, value) => n + value.length, 0) >
      MAX_REUSABLE_BLOCK_CHARACTERS
    )
      return;
    this.reusableBlocks.delete(key);
    this.reusableBlocks.set(key, values);
    if (this.reusableBlocks.size > MAX_REUSABLE_BLOCKS)
      this.reusableBlocks.delete(this.reusableBlocks.keys().next().value!);
  }

  private reuseBlock(block: TranslationBlock): boolean {
    const key = blockShape(block);
    const values = this.reusableBlocks.get(key);
    if (!values) return false;
    this.reusableBlocks.delete(key);
    this.reusableBlocks.set(key, values);
    block.segments.forEach(({ id }, index) => this.translations.set(id, values[index]!));
    return true;
  }

  private retainRecords(keep: (record: SourceRecord) => boolean): void {
    const removed = new Set<string>();
    this.records = this.records.filter((record) => {
      if (keep(record)) return true;
      this.known.get(record.target)?.delete(record.attribute ?? '');
      this.staleRecordIds.delete(record.id);
      for (const { id } of record.segments) {
        removed.add(id);
        this.segmentFailures.delete(id);
        this.processedSegmentIds.delete(id);
      }
      return false;
    });
    if (removed.size)
      this.blocks = this.blocks.flatMap((block) => {
        const segments = block.segments.filter(({ id }) => !removed.has(id));
        if (segments.length === block.segments.length) return [block];
        this.saveReusableBlock(block);
        if (!segments.length) return [];
        const remaining = { ...block, segments };
        this.prunedBlocks.add(remaining);
        return [remaining];
      });
    for (const id of removed) this.translations.delete(id);
  }

  private watch(root: HTMLElement): PageChangeMonitor {
    this.remember(this.records);
    this.changes = new PageChangeMonitor(this.document, root, {
      checkRoute: this.checkRoute,
      isBusy: () => this.status.state === 'translating' || this.status.state === 'scanning',
      isKnown: this.isKnown,
      rebindNode: (previous, replacement) => {
        const fields = this.known.get(previous);
        if (!fields || !(replacement instanceof HTMLElement || replacement instanceof Text)) return;
        for (const [field, record] of fields) {
          if (
            record.appliedValue === undefined ||
            currentRecordValue({ ...record, target: replacement }) !== record.appliedValue
          )
            continue;
          record.target = replacement;
          const updated = this.known.get(replacement) ?? new Map<string, SourceRecord>();
          updated.set(field, record);
          this.known.set(replacement, updated);
          fields.delete(field);
        }
      },
      rootLost: () => {
        this.root = undefined;
        this.interruptPageWork();
      },
      scan: async (changes) => {
        const watcher = this.changes;
        try {
          await this.scanChanges(changes);
        } catch {
          if (watcher && watcher === this.changes)
            this.setStatus({ ...this.status, state: 'error', message: '未能读取新出现的正文。' });
        }
      },
    });
    return this.changes;
  }

  private unwatch(): void {
    this.changes?.dispose();
    this.changes = undefined;
    this.reusableBlocks.clear();
    this.incrementalWork = false;
  }

  handleNavigation(kind: PageNavigation): void {
    if (kind === 'pagination' && this.changes) {
      const rescan = this.incrementalWork;
      this.interruptPageWork();
      if (rescan) this.changes.rescan();
    } else this.invalidateForNavigation();
  }

  private interruptPageWork(): void {
    this.incrementalWork = false;
    this.generation++;
    if (this.sessionId) this.cancelBackgroundSession(this.sessionId);
    this.sessionId = '';
    this.retainRecords(
      (r) =>
        r.target.isConnected &&
        r.appliedValue !== undefined &&
        currentRecordValue(r) === r.appliedValue,
    );
    const count = this.records.length;
    this.setStatus({
      ...IDLE_STATUS,
      state: 'completed',
      total: count,
      translated: count,
      message: '等待新正文…',
    });
  }

  private async scanChanges({ regions, findRoot }: PageChanges): Promise<void> {
    const watcher = this.changes;
    const options = this.lastOptions;
    const generation = this.generation;
    const current = () => watcher === this.changes && generation === this.generation;
    if (!watcher || !options || !current()) return;
    let root = this.root;
    if (findRoot || !root?.isConnected) {
      const replacement =
        watcher.replacementRoot() ??
        (await detectMainContentAsync(this.document, { shouldContinue: current }))?.root;
      this.checkRoute();
      if (!current() || !replacement) return;
      root = this.root = replacement;
      watcher.bind(root);
      regions = [root];
    }
    const countBefore = this.records.length;
    let replay = false;
    this.retainRecords((record) => {
      if (!record.target.isConnected) return false;
      const value = currentRecordValue(record);
      if (record.appliedValue !== undefined && value === record.appliedValue) return true;
      if (!root.contains(record.target) || value !== record.originalValue) return false;
      if (record.appliedValue === undefined && this.staleRecordIds.has(record.id)) return false;
      if (record.appliedValue !== undefined) {
        delete record.appliedValue;
        replay = true;
      }
      return true;
    });
    if (replay || countBefore !== this.records.length)
      applyTranslations(root, this.records, this.translations);
    const id = createSessionId();
    const added = await collectPageSourcesAsync(root, id, 50, {
      regions,
      shouldContinue: current,
      include: (target, value, field) => !this.isKnown(target, value, field),
    });
    this.checkRoute();
    if (!current()) {
      if (this.changes === watcher) watcher.rescan();
      return;
    }
    const live = added.records.filter((record) => recordCanTranslate(root, record));
    const ids = new Set(live.flatMap((r) => r.segments.map((s) => s.id)));
    const blocks = added.blocks.flatMap((block) => {
      const segments = block.segments.filter((s) => ids.has(s.id));
      return segments.length ? [{ ...block, segments }] : [];
    });
    if (!blocks.length && countBefore === this.records.length && !replay) return;
    this.records.push(...live);
    this.blocks.push(...blocks);
    this.remember(live);
    const missing = blocks.filter((block) => !this.reuseBlock(block));
    if (missing.length < blocks.length) applyTranslations(root, live, this.translations);
    const translated = this.records.filter((r) => r.appliedValue !== undefined).length;
    const failureDetails = buildFailureDetails(
      this.records,
      this.translations,
      this.processedSegmentIds,
      this.segmentFailures,
      this.staleRecordIds,
      false,
    );
    this.setStatus({
      ...this.status,
      total: this.records.length,
      translated,
      failed: failureCount(failureDetails),
      failureDetails,
      state: missing.length ? 'translating' : 'completed',
      message: missing.length
        ? '正在翻译新出现的正文…'
        : `翻译完成：成功 ${translated}，失败 ${failureCount(failureDetails)}。`,
    });
    if (!missing.length || !current()) return;
    this.sessionId = id;
    const work = ++this.generation;
    this.incrementalWork = true;
    void this.translateBlocks(missing, options, work)
      .catch(() => {
        if (this.generation === work)
          this.setStatus({
            ...this.status,
            state: 'error',
            message: '新增正文翻译失败，已完成的译文保持不变。',
          });
      })
      .finally(() => {
        if (this.generation === work) this.incrementalWork = false;
      });
  }

  private async run(options: TranslationSessionOptions, selectionRange?: Range): Promise<void> {
    this.generation += 1;
    const generation = this.generation;
    this.sessionId = createSessionId();
    this.restoreHistory.push(...this.records.filter((record) => record.appliedValue !== undefined));
    this.root = undefined;
    this.records = [];
    this.blocks = [];
    this.clearTracking();
    const baseStatus: PageTranslationStatus = {
      ...IDLE_STATUS,
      total: this.restoreHistory.length,
      translated: this.restoreHistory.length,
    };
    this.setStatus({
      ...baseStatus,
      state: 'scanning',
      message: selectionRange ? '正在识别选中的正文…' : '正在识别网页正文…',
    });

    let root: HTMLElement;
    let collected: CollectedPageSources;
    if (selectionRange) {
      const selection = await collectSelectionSourcesAsync(
        selectionRange,
        this.sessionId,
        50,
        () => generation === this.generation,
      );
      if (generation !== this.generation) return;
      if (!selection || selection.records.length === 0) {
        this.setStatus({
          ...baseStatus,
          state: 'error',
          message: '选中的内容中没有可翻译的英文正文，请重新选择。',
        });
        return;
      }
      root = selection.root;
      collected = selection;
    } else {
      const detection = await detectMainContentAsync(this.document, {
        shouldContinue: () => generation === this.generation,
      });
      if (generation !== this.generation) return;
      if (!detection) {
        this.setStatus({
          ...baseStatus,
          state: 'error',
          message: '未识别到正文区域，本页未进行任何修改。',
        });
        return;
      }

      root = detection.root;
      this.root = root;
      if (options.dynamicTranslationEnabled) this.watch(root);
      collected = await collectPageSourcesAsync(root, this.sessionId, 50, {
        shouldContinue: () => generation === this.generation,
      });
    }
    if (generation !== this.generation) return;
    if (collected.records.length === 0) {
      this.setStatus({
        ...baseStatus,
        state: 'error',
        message: '正文中没有找到可翻译的英文内容。',
      });
      return;
    }

    this.root = root;
    this.records = collected.records;
    this.blocks = collected.blocks;
    if (this.changes) this.remember(collected.records);
    this.setStatus({
      state: 'translating',
      total: this.restoreHistory.length + collected.records.length,
      translated: this.restoreHistory.length,
      failed: 0,
      failureDetails: {},
      message: selectionRange ? '正在翻译选中的内容…' : `正在翻译 0 / ${collected.records.length}…`,
    });
    await this.translateBlocks(collected.blocks, options, generation);
  }

  private async translateBlocks(
    sourceBlocks: TranslationBlock[],
    options: TranslationSessionOptions,
    generation: number,
  ): Promise<void> {
    const batches = buildTranslationBatches(sourceBlocks, options.batchCharacterLimit);

    let lastError = '';
    const { processedSegmentIds, segmentFailures, staleRecordIds } = this;
    const sources = new Map<string, SourceRecord>();
    if (this.changes || staleRecordIds.size) {
      for (const record of this.records)
        for (const segment of record.segments) sources.set(segment.id, record);
    }
    for (const block of sourceBlocks)
      for (const { id } of block.segments) {
        processedSegmentIds.delete(id);
        segmentFailures.delete(id);
        const source = sources.get(id);
        if (source) staleRecordIds.delete(source.id);
      }

    const commitBatch = (blocks: TranslationBlock[], response: TranslateBatchResponse): void => {
      if (!this.root) return;
      for (const block of blocks) {
        for (const segment of block.segments) processedSegmentIds.add(segment.id);
      }

      if (!response.ok) {
        lastError = response.message ?? '模型服务没有返回有效结果。';
        for (const block of blocks) {
          for (const segment of block.segments) {
            segmentFailures.set(segment.id, response.code);
          }
        }
      } else {
        for (const translation of response.result.translations) {
          this.translations.set(translation.id, translation.text);
        }
        for (const failure of response.result.failures) {
          segmentFailures.set(failure.id, failure.reason);
        }
        const mutation = applyTranslations(this.root, this.records, this.translations);
        for (const recordId of mutation.staleRecordIds) staleRecordIds.add(recordId);
      }

      const failureDetails = buildFailureDetails(
        this.records,
        this.translations,
        processedSegmentIds,
        segmentFailures,
        staleRecordIds,
        false,
      );
      this.status.translated =
        this.restoreHistory.length +
        this.records.filter((record) => record.appliedValue !== undefined).length;
      this.status.failed = failureCount(failureDetails);
      this.status.failureDetails = failureDetails;
      this.setStatus({
        ...this.status,
        message: `正在翻译 ${this.status.translated + this.status.failed} / ${this.status.total}…`,
      });
    };

    await mapWithConcurrency(batches, options.concurrency, async (blocks, batchIndex) => {
      this.checkRoute();
      if (generation !== this.generation || !this.root) return;
      if (this.changes) {
        const root = this.root;
        blocks = blocks.flatMap((block) => {
          const segments = block.segments.filter(({ id }) => {
            const source = sources.get(id);
            if (source && recordCanTranslate(root, source)) return true;
            if (source) staleRecordIds.add(source.id);
            return false;
          });
          return segments.length ? [{ ...block, segments }] : [];
        });
        if (!blocks.length) return;
      }

      const message: TranslateBatchMessage = {
        version: 1,
        type: 'TRANSLATE_BATCH',
        payload: {
          requestId: `${this.sessionId}:request:${batchIndex + 1}`,
          sessionId: this.sessionId,
          generation,
          blocks,
        },
      };

      let response: TranslateBatchResponse;
      try {
        response = (await chrome.runtime.sendMessage(message)) as TranslateBatchResponse;
      } catch {
        response = {
          ok: false,
          code: 'NETWORK_ERROR',
          message: '无法连接扩展后台，请重新加载扩展后再试。',
        };
      }

      this.checkRoute();
      if (generation !== this.generation || !this.root) return;
      commitBatch(blocks, response);
    });

    if (generation !== this.generation) return;
    const finalFailureDetails = buildFailureDetails(
      this.records,
      this.translations,
      processedSegmentIds,
      segmentFailures,
      staleRecordIds,
      true,
    );
    this.status.failureDetails = finalFailureDetails;
    this.status.failed = failureCount(finalFailureDetails);
    const finalState = this.records.some((record) => record.appliedValue !== undefined)
      ? 'completed'
      : 'error';
    const failureSummary = formatFailureDetails(finalFailureDetails);
    this.setStatus({
      ...this.status,
      state: finalState,
      message:
        finalState === 'completed'
          ? `翻译完成：成功 ${this.status.translated}，失败 ${this.status.failed}。${failureSummary ? `失败原因：${failureSummary}。` : ''}`
          : `${lastError || (this.restoreHistory.length > 0 ? '本次内容没有翻译成功，已有译文保持不变。' : '没有节点翻译成功，页面保持原文。')}${failureSummary ? ` 失败原因：${failureSummary}。` : ''}`,
    });
  }
}
