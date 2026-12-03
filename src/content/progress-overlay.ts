import type { PageTranslationStatus } from '../messaging/protocol';
import { OVERLAY_INSET, ProgressOverlayPlacement } from './progress-overlay-placement';

export interface ProgressOverlayActions {
  onStop: () => void;
  onRetry: () => void;
  onRestore: () => void;
}

export class TranslationProgressOverlay {
  private host: HTMLDivElement | undefined;
  private detailToggle: HTMLButtonElement | undefined;
  private statusElement: HTMLElement | undefined;
  private countElement: HTMLElement | undefined;
  private detailElement: HTMLElement | undefined;
  private progressElement: HTMLElement | undefined;
  private stopButton: HTMLButtonElement | undefined;
  private retryButton: HTMLButtonElement | undefined;
  private restoreButton: HTMLButtonElement | undefined;
  private showingIssue = false;
  private readonly placement = new ProgressOverlayPlacement();
  private detachPlacement: (() => void) | undefined;

  constructor(
    private readonly document: Document,
    private readonly actions: ProgressOverlayActions,
  ) {}

  update(status: PageTranslationStatus): void {
    if (status.state === 'idle') {
      this.remove();
      return;
    }

    this.ensureMounted();
    if (
      !this.statusElement ||
      !this.detailToggle ||
      !this.countElement ||
      !this.detailElement ||
      !this.progressElement ||
      !this.stopButton ||
      !this.retryButton ||
      !this.restoreButton
    ) {
      return;
    }

    const isTranslating = status.state === 'scanning' || status.state === 'translating';
    const stateLabel: Record<PageTranslationStatus['state'], string> = {
      idle: '准备就绪',
      scanning: '正在识别正文',
      translating: '正在翻译',
      completed: '翻译完成',
      stopped: '翻译已停止',
      error: '翻译遇到问题',
    };
    const processed = status.translated + status.failed;
    const progress = status.total > 0 ? Math.round((processed / status.total) * 100) : 0;

    this.statusElement.textContent = stateLabel[status.state];
    this.countElement.textContent = status.total
      ? `${isTranslating ? processed : status.translated}/${status.total}`
      : '';
    if (this.detailElement.textContent !== status.message)
      this.detailElement.textContent = status.message;
    const hasIssue =
      status.state === 'error' || (status.state === 'completed' && status.failed > 0);
    if (hasIssue !== this.showingIssue) this.setDetailsOpen(hasIssue);
    this.showingIssue = hasIssue;
    this.progressElement.style.width = `${Math.max(0, Math.min(progress, 100))}%`;
    this.progressElement.parentElement!.hidden = !isTranslating;
    this.stopButton.hidden = !isTranslating && !status.watchingChanges;
    this.stopButton.textContent = isTranslating ? '停止' : '停止补译';
    this.stopButton.title = isTranslating ? '停止翻译' : '停止自动补译';
    this.stopButton.setAttribute('aria-label', this.stopButton.title);
    this.retryButton.hidden = isTranslating || status.failed === 0;
    this.retryButton.textContent = `重试 ${status.failed}`;
    this.retryButton.title = `重试失败内容（${status.failed}）`;
    this.retryButton.setAttribute('aria-label', this.retryButton.title);
    this.restoreButton.hidden = status.translated === 0;
  }

  remove(): void {
    this.detachPlacement?.();
    this.detachPlacement = undefined;
    this.host?.remove();
    this.host = undefined;
    this.detailToggle = undefined;
    this.statusElement = undefined;
    this.countElement = undefined;
    this.detailElement = undefined;
    this.progressElement = undefined;
    this.stopButton = undefined;
    this.retryButton = undefined;
    this.restoreButton = undefined;
    this.showingIssue = false;
  }

  private setDetailsOpen(open: boolean): void {
    if (!this.detailToggle || !this.detailElement) return;
    this.detailToggle.setAttribute('aria-expanded', String(open));
    this.detailElement.hidden = !open;
  }

  private ensureMounted(): void {
    if (this.host?.isConnected) return;
    this.detachPlacement?.();

    const host = this.document.createElement('div');
    host.dataset.domlingoOverlay = 'true';
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = this.document.createElement('style');
    style.textContent = `
      :host { all: initial; }
      .panel, .panel * { box-sizing: border-box; }
      .panel { position: fixed; z-index: 2147483647; right: ${OVERLAY_INSET}px; bottom: ${OVERLAY_INSET}px; width: max-content; max-width: min(264px, calc(100% - ${OVERLAY_INSET * 2}px)); max-height: calc(100% - ${OVERLAY_INSET * 2}px); overflow: auto; padding: 3px 5px; border: 1px solid #dce0ea; border-radius: 8px; color: #172033; background: #fff; box-shadow: 0 2px 8px rgba(16, 24, 40, 0.12); font: 12px/16px Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      .bar, .actions, .status-toggle { display: flex; align-items: center; }
      .bar { flex-wrap: wrap; gap: 1px 4px; }
      .actions { flex-wrap: wrap; max-width: 100%; gap: 2px; margin-left: auto; }
      .actions:not(:has(button:not([hidden]))) { display: none; }
      button { min-height: 24px; padding: 0 5px; border: 0; border-radius: 4px; color: #4338ca; background: transparent; cursor: pointer; font: inherit; white-space: nowrap; }
      button:hover { background: #f2f3f7; }
      .status-toggle { max-width: 100%; gap: 4px; color: #172033; cursor: grab; touch-action: none; user-select: none; }
      .status-toggle:active { cursor: grabbing; }
      .status-toggle::after { content: ''; width: 5px; height: 5px; margin: 0 2px 2px; border: solid #667085; border-width: 0 1px 1px 0; transform: rotate(45deg); }
      .status-toggle[aria-expanded="true"]::after { margin-bottom: -2px; transform: rotate(225deg); }
      strong { font-weight: 600; }
      .count { color: #556075; font-variant-numeric: tabular-nums; }
      .count:empty { display: none; }
      p { margin: 3px 5px; color: #596579; overflow-wrap: anywhere; }
      .track { height: 2px; margin: 1px 2px 0; overflow: hidden; border-radius: 2px; background: #e6e6fb; }
      .progress { width: 0; height: 100%; border-radius: inherit; background: #4f46e5; transition: width 180ms ease; }
      button[data-action="stop"] { color: #a53528; }
      button:focus-visible { outline: 2px solid #6366f1; outline-offset: -2px; }
      [hidden] { display: none; }
    `;

    const panel = this.document.createElement('section');
    panel.className = 'panel';
    panel.setAttribute('aria-live', 'polite');
    panel.setAttribute('aria-label', 'DomLingo 翻译进度');
    const bar = this.document.createElement('div');
    bar.className = 'bar';
    const detailToggle = this.document.createElement('button');
    detailToggle.type = 'button';
    detailToggle.className = 'status-toggle';
    detailToggle.title = '翻译详情';
    detailToggle.setAttribute('aria-expanded', 'false');
    detailToggle.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown ArrowLeft ArrowRight');
    const statusElement = this.document.createElement('strong');
    const countElement = this.document.createElement('span');
    countElement.className = 'count';
    detailToggle.append(statusElement, countElement);
    const detailElement = this.document.createElement('p');
    detailElement.id = 'translation-detail';
    detailElement.hidden = true;
    detailToggle.setAttribute('aria-controls', detailElement.id);
    detailToggle.addEventListener('click', () =>
      this.setDetailsOpen(detailElement.hidden === true),
    );
    const track = this.document.createElement('div');
    track.className = 'track';
    track.setAttribute('aria-hidden', 'true');
    const progressElement = this.document.createElement('div');
    progressElement.className = 'progress';
    track.append(progressElement);

    const actions = this.document.createElement('div');
    actions.className = 'actions';
    const restoreButton = this.document.createElement('button');
    restoreButton.type = 'button';
    restoreButton.dataset.action = 'restore';
    restoreButton.textContent = '恢复原文';
    const stopButton = this.document.createElement('button');
    stopButton.type = 'button';
    stopButton.dataset.action = 'stop';
    stopButton.textContent = '停止翻译';
    const retryButton = this.document.createElement('button');
    retryButton.type = 'button';
    retryButton.dataset.action = 'retry';
    retryButton.textContent = '重试失败内容';
    actions.append(restoreButton, retryButton, stopButton);
    bar.append(detailToggle, actions);
    panel.append(bar, track, detailElement);
    shadow.append(style, panel);

    this.detailToggle = detailToggle;
    this.statusElement = statusElement;
    this.countElement = countElement;
    this.detailElement = detailElement;
    this.progressElement = progressElement;
    this.stopButton = stopButton;
    this.retryButton = retryButton;
    this.restoreButton = restoreButton;
    stopButton.addEventListener('click', this.actions.onStop);
    retryButton.addEventListener('click', this.actions.onRetry);
    restoreButton.addEventListener('click', this.actions.onRestore);

    this.document.documentElement.append(host);
    this.host = host;
    this.detachPlacement = this.placement.attach(panel, detailToggle);
  }
}
