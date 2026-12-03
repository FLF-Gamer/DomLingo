import type { SourceKind, TranslationBlock, TranslationSegment } from '../translation/types';
import {
  containsEnglish,
  isContextExcludedElement,
  isElementVisible,
  isExcludedElement,
  MAX_CONTEXT_CHARACTERS,
  normalizeContext,
  SEMANTIC_BLOCK_SELECTOR,
} from './content-rules';

type SupportedAttribute = 'placeholder' | 'alt' | 'title' | 'aria-label' | 'value';
export type ScanRegion = HTMLElement | Text;
interface PageScanOptions {
  regions?: ScanRegion[];
  include?: (target: ScanRegion, value: string, attribute?: SupportedAttribute) => boolean;
  shouldContinue?: () => boolean;
}
const MAX_SEGMENT_CHARACTERS = 1_600;

export interface SourceRecord {
  id: string;
  kind: SourceKind;
  originalValue: string;
  sourceText: string;
  leadingWhitespace: string;
  trailingWhitespace: string;
  blockId: string;
  segments: TranslationSegment[];
  target: Text | HTMLElement;
  attribute?: SupportedAttribute;
  textRange?: { start: number; end: number };
  appliedValue?: string;
}

export interface CollectedPageSources {
  records: SourceRecord[];
  blocks: TranslationBlock[];
}

export interface CollectedSelectionSources extends CollectedPageSources {
  root: HTMLElement;
}

export interface MutationSummary {
  applied: number;
  restored: number;
  stale: number;
  staleRecordIds: string[];
}

export function splitLongSourceText(
  value: string,
  maximumCharacters = MAX_SEGMENT_CHARACTERS,
): string[] {
  const safeMaximum = Math.max(200, Math.floor(maximumCharacters));
  if (value.length <= safeMaximum) return [value];

  const parts: string[] = [];
  let remaining = value;
  while (remaining.length > safeMaximum) {
    const minimumBoundary = Math.floor(safeMaximum * 0.55);
    const window = remaining.slice(0, safeMaximum + 1);
    let boundary = -1;
    const sentenceBoundary = /[.!?。！？](?:\s+|$)/g;
    for (let match = sentenceBoundary.exec(window); match; match = sentenceBoundary.exec(window)) {
      const candidate = match.index + match[0].length;
      if (candidate >= minimumBoundary && candidate <= safeMaximum) boundary = candidate;
    }

    if (boundary < minimumBoundary) boundary = window.lastIndexOf(' ', safeMaximum);
    if (boundary < minimumBoundary) boundary = safeMaximum;

    const part = remaining.slice(0, boundary).trim();
    if (part) parts.push(part);
    remaining = remaining.slice(boundary).trimStart();
  }
  if (remaining) parts.push(remaining);
  return parts;
}

function splitWhitespace(value: string): {
  leadingWhitespace: string;
  sourceText: string;
  trailingWhitespace: string;
} {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(value);
  return {
    leadingWhitespace: match?.[1] ?? '',
    sourceText: match?.[2] ?? value,
    trailingWhitespace: match?.[3] ?? '',
  };
}

function nearestSemanticBlock(element: HTMLElement, root: HTMLElement): HTMLElement {
  const tableRow = element.closest<HTMLElement>('tr');
  if (tableRow && (tableRow === root || root.contains(tableRow))) return tableRow;

  const block = element.closest<HTMLElement>(SEMANTIC_BLOCK_SELECTOR);
  return block && (block === root || root.contains(block))
    ? block
    : (element.parentElement ?? root);
}

function contextForBlock(block: HTMLElement): string {
  const walker = block.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let context = '';

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = (node as Text).parentElement;
    if (!parent || isContextExcludedElement(parent) || !isElementVisible(parent)) continue;
    const value = normalizeContext(node.nodeValue ?? '');
    if (value) context = (context ? context + ' ' + value : value).slice(0, MAX_CONTEXT_CHARACTERS);
    if (context.length === MAX_CONTEXT_CHARACTERS) break;
  }

  return context;
}

function addRecord(
  records: SourceRecord[],
  blockIds: Map<HTMLElement, string>,
  sessionId: string,
  kind: SourceKind,
  value: string,
  target: Text | HTMLElement,
  root: HTMLElement,
  attribute?: SupportedAttribute,
  textRange?: SourceRecord['textRange'],
): void {
  const selectedValue = textRange ? value.slice(textRange.start, textRange.end) : value;
  const { leadingWhitespace, sourceText, trailingWhitespace } = splitWhitespace(selectedValue);
  if (!sourceText || !containsEnglish(sourceText)) return;

  const element = target instanceof Text ? target.parentElement : target;
  if (!element) return;
  const block = nearestSemanticBlock(element, root);
  let blockId = blockIds.get(block);
  if (!blockId) {
    blockId = `${sessionId}:block:${blockIds.size + 1}`;
    blockIds.set(block, blockId);
  }

  const id = `${sessionId}:source:${records.length + 1}`;
  const sourceParts = splitLongSourceText(sourceText);
  const segments = sourceParts.map((text, index) => ({
    id: sourceParts.length === 1 ? id : `${id}:part:${index + 1}`,
    text,
  }));

  records.push({
    id,
    kind,
    originalValue: value,
    sourceText,
    leadingWhitespace,
    trailingWhitespace,
    blockId,
    segments,
    target,
    ...(attribute ? { attribute } : {}),
    ...(textRange ? { textRange } : {}),
  });
}

function collectTextNodes(
  root: HTMLElement,
  records: SourceRecord[],
  blockIds: Map<HTMLElement, string>,
  sessionId: string,
): void {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const textNode = node as Text;
    const parent = textNode.parentElement;
    const value = textNode.nodeValue ?? '';
    if (!parent || isExcludedElement(parent) || !isElementVisible(parent)) continue;
    addRecord(records, blockIds, sessionId, 'text-node', value, textNode, root);
  }
}

function collectAttributes(
  root: HTMLElement,
  records: SourceRecord[],
  blockIds: Map<HTMLElement, string>,
  sessionId: string,
): void {
  const elements = [root, ...root.querySelectorAll<HTMLElement>('*')];
  for (const element of elements) {
    if (isExcludedElement(element) || !isElementVisible(element)) continue;

    const attributes: Array<[SourceKind, SupportedAttribute, string | null]> = [
      ['placeholder', 'placeholder', element.getAttribute('placeholder')],
      ['alt', 'alt', element.getAttribute('alt')],
      ['title', 'title', element.getAttribute('title')],
      ['aria-label', 'aria-label', element.getAttribute('aria-label')],
    ];

    if (
      element instanceof HTMLInputElement &&
      ['button', 'submit', 'reset'].includes(element.type)
    ) {
      attributes.push(['input-value', 'value', element.value]);
    }

    for (const [kind, attribute, value] of attributes) {
      if (value !== null) {
        addRecord(records, blockIds, sessionId, kind, value, element, root, attribute);
      }
    }
  }
}

export function collectPageSources(root: HTMLElement, sessionId: string): CollectedPageSources {
  const records: SourceRecord[] = [];
  const blockIds = new Map<HTMLElement, string>();
  collectTextNodes(root, records, blockIds, sessionId);
  collectAttributes(root, records, blockIds, sessionId);

  return buildCollectedPageSources(root, records);
}

function yieldToMainThread(document: Document): Promise<void> {
  return new Promise((resolve) => {
    const view = document.defaultView;
    if (!view) {
      resolve();
      return;
    }
    view.setTimeout(resolve, 0);
  });
}

export async function collectPageSourcesAsync(
  root: HTMLElement,
  sessionId: string,
  yieldEvery = 50,
  options: PageScanOptions = {},
): Promise<CollectedPageSources> {
  const safeYieldEvery = Number.isFinite(yieldEvery) ? Math.max(1, Math.floor(yieldEvery)) : 50;
  const records: SourceRecord[] = [];
  const blockIds = new Map<HTMLElement, string>();
  let scanned = 0;
  const addText = (textNode: Text) => {
    const parent = textNode.parentElement;
    const value = textNode.nodeValue ?? '';
    if (
      parent &&
      (!options.include || options.include(textNode, value)) &&
      !isExcludedElement(parent) &&
      isElementVisible(parent)
    ) {
      addRecord(records, blockIds, sessionId, 'text-node', value, textNode, root);
    }
  };
  for (const region of options.regions ?? [root]) {
    if (!root.contains(region)) continue;
    if (region instanceof Text) {
      addText(region);
      continue;
    }
    const walker = root.ownerDocument.createTreeWalker(region, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      addText(node as Text);
      if (++scanned % safeYieldEvery === 0) {
        await yieldToMainThread(root.ownerDocument);
        if (options.shouldContinue?.() === false) return { records: [], blocks: [] };
      }
    }
    const elements = [
      region,
      ...region.querySelectorAll<HTMLElement>('[placeholder],[alt],[title],[aria-label],input'),
    ];
    for (const element of elements) {
      if (!isExcludedElement(element) && isElementVisible(element)) {
        const attributes: Array<[SourceKind, SupportedAttribute, string | null]> = [
          ['placeholder', 'placeholder', element.getAttribute('placeholder')],
          ['alt', 'alt', element.getAttribute('alt')],
          ['title', 'title', element.getAttribute('title')],
          ['aria-label', 'aria-label', element.getAttribute('aria-label')],
        ];
        if (
          element instanceof HTMLInputElement &&
          ['button', 'submit', 'reset'].includes(element.type)
        ) {
          attributes.push(['input-value', 'value', element.value]);
        }
        for (const [kind, attribute, value] of attributes) {
          if (value !== null && (!options.include || options.include(element, value, attribute))) {
            addRecord(records, blockIds, sessionId, kind, value, element, root, attribute);
          }
        }
      }
      if (++scanned % safeYieldEvery === 0) {
        await yieldToMainThread(root.ownerDocument);
        if (options.shouldContinue?.() === false) return { records: [], blocks: [] };
      }
    }
  }

  const blockById = new Map<string, TranslationBlock>();
  for (const record of records) {
    appendToBlock(root, record, blockById, false);
    if (++scanned % safeYieldEvery === 0) {
      await yieldToMainThread(root.ownerDocument);
      if (options.shouldContinue?.() === false) return { records: [], blocks: [] };
    }
  }
  return { records, blocks: [...blockById.values()] };
}

export async function collectSelectionSourcesAsync(
  range: Range,
  sessionId: string,
  yieldEvery = 50,
  shouldContinue: () => boolean = () => true,
): Promise<CollectedSelectionSources | undefined> {
  const ancestor = range.commonAncestorContainer;
  const root = ancestor instanceof HTMLElement ? ancestor : ancestor.parentElement;
  if (
    range.collapsed ||
    !(root instanceof HTMLElement) ||
    !root.isConnected ||
    root.getRootNode() !== root.ownerDocument ||
    isExcludedElement(root) ||
    !isElementVisible(root)
  ) {
    return undefined;
  }

  const records: SourceRecord[] = [];
  const blockIds = new Map<HTMLElement, string>();
  const safeYieldEvery = Number.isFinite(yieldEvery) ? Math.max(1, Math.floor(yieldEvery)) : 50;
  const walker = root.ownerDocument.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        if (!range.intersectsNode(node)) return NodeFilter.FILTER_REJECT;
        const element = node instanceof Element ? node : node.parentElement;
        if (
          !element ||
          isExcludedElement(element) ||
          element.closest(
            'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]',
          ) ||
          !isElementVisible(element)
        ) {
          return NodeFilter.FILTER_REJECT;
        }
        return node instanceof Text ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    },
  );

  let scanned = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!shouldContinue()) return undefined;
    const target = node as Text;
    const value = target.data;
    const start = target === range.startContainer ? range.startOffset : 0;
    const end = target === range.endContainer ? range.endOffset : value.length;
    if (start < end) {
      addRecord(records, blockIds, sessionId, 'text-node', value, target, root, undefined, {
        start,
        end,
      });
    }
    scanned += 1;
    if (scanned % safeYieldEvery === 0) await yieldToMainThread(root.ownerDocument);
  }

  return { root, ...buildCollectedPageSources(root, records, true) };
}

function buildCollectedPageSources(
  root: HTMLElement,
  records: SourceRecord[],
  selectedOnly = false,
): CollectedPageSources {
  const blockById = new Map<string, TranslationBlock>();
  for (const record of records) appendToBlock(root, record, blockById, selectedOnly);
  return { records, blocks: [...blockById.values()] };
}

function appendToBlock(
  root: HTMLElement,
  record: SourceRecord,
  blockById: Map<string, TranslationBlock>,
  selectedOnly: boolean,
): void {
  let block = blockById.get(record.blockId);
  if (!block) {
    const element = record.target instanceof Text ? record.target.parentElement : record.target;
    const semanticBlock = element ? nearestSemanticBlock(element, root) : root;
    block = {
      id: record.blockId,
      context: selectedOnly ? '' : contextForBlock(semanticBlock),
      segments: [],
    };
    blockById.set(record.blockId, block);
  }
  if (selectedOnly) block.context = normalizeContext(`${block.context} ${record.sourceText}`);
  block.segments.push(...record.segments);
}

export function currentRecordValue(record: SourceRecord): string | undefined {
  if (record.target instanceof Text) return record.target.nodeValue ?? '';
  if (record.attribute === 'value' && record.target instanceof HTMLInputElement) {
    return record.target.value;
  }
  return record.attribute ? (record.target.getAttribute(record.attribute) ?? undefined) : undefined;
}

export function recordCanTranslate(root: HTMLElement, record: SourceRecord): boolean {
  const element = record.target instanceof Text ? record.target.parentElement : record.target;
  return (
    !!element &&
    isRecordInRoot(record, root) &&
    currentRecordValue(record) === record.originalValue &&
    !isExcludedElement(element) &&
    isElementVisible(element)
  );
}

function writeRecordValue(record: SourceRecord, value: string): void {
  if (record.target instanceof Text) {
    record.target.nodeValue = value;
  } else if (record.attribute === 'value' && record.target instanceof HTMLInputElement) {
    record.target.value = value;
  } else if (record.attribute) {
    record.target.setAttribute(record.attribute, value);
  }
}

function isRecordInRoot(record: SourceRecord, root: HTMLElement): boolean {
  const node = record.target;
  return node.isConnected && (node === root || root.contains(node));
}

function transactionId(record: SourceRecord): string {
  return record.kind === 'text-node' ? record.blockId : record.id;
}

function groupRecordsByTransaction(records: SourceRecord[]): SourceRecord[][] {
  const grouped = new Map<string, SourceRecord[]>();
  for (const record of records) {
    const id = transactionId(record);
    const transaction = grouped.get(id) ?? [];
    transaction.push(record);
    grouped.set(id, transaction);
  }
  return [...grouped.values()];
}

export function applyTranslations(
  root: HTMLElement,
  records: SourceRecord[],
  translations: ReadonlyMap<string, string>,
): MutationSummary {
  const summary: MutationSummary = { applied: 0, restored: 0, stale: 0, staleRecordIds: [] };

  for (const transaction of groupRecordsByTransaction(records)) {
    const pending = transaction.filter((record) => record.appliedValue === undefined);
    if (pending.length === 0) continue;

    const translatedByRecord = pending.map((record) =>
      record.segments.map((segment) => translations.get(segment.id)),
    );
    if (translatedByRecord.some((parts) => parts.some((part) => part === undefined))) continue;

    const staleRecords = pending.filter((record) => !recordCanTranslate(root, record));
    if (staleRecords.length > 0) {
      summary.stale += staleRecords.length;
      summary.staleRecordIds.push(...staleRecords.map((record) => record.id));
      continue;
    }

    for (let index = 0; index < pending.length; index += 1) {
      const record = pending[index]!;
      const translatedParts = translatedByRecord[index] as string[];
      const prefix = record.textRange ? record.originalValue.slice(0, record.textRange.start) : '';
      const suffix = record.textRange ? record.originalValue.slice(record.textRange.end) : '';
      const appliedValue = `${prefix}${record.leadingWhitespace}${translatedParts.join('')}${record.trailingWhitespace}${suffix}`;
      writeRecordValue(record, appliedValue);
      record.appliedValue = appliedValue;
      summary.applied += 1;
    }
  }

  return summary;
}

export function restoreOriginals(root: HTMLElement, records: SourceRecord[]): MutationSummary {
  const summary: MutationSummary = { applied: 0, restored: 0, stale: 0, staleRecordIds: [] };

  for (const record of records) {
    if (record.appliedValue === undefined) continue;
    if (!isRecordInRoot(record, root) || currentRecordValue(record) !== record.appliedValue) {
      summary.stale += 1;
      summary.staleRecordIds.push(record.id);
      continue;
    }

    writeRecordValue(record, record.originalValue);
    delete record.appliedValue;
    summary.restored += 1;
  }

  return summary;
}
