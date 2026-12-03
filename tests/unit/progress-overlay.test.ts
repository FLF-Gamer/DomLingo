import { afterEach, describe, expect, it, vi } from 'vitest';

import { TranslationProgressOverlay } from '../../src/content/progress-overlay';
import type { PageTranslationStatus } from '../../src/messaging/protocol';

function captureShadow() {
  const attach = Element.prototype.attachShadow;
  let shadow: ShadowRoot;
  vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init) {
    shadow = attach.call(this, init);
    return shadow;
  });
  return () => shadow;
}

describe('TranslationProgressOverlay', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    document.querySelector('[data-domlingo-overlay]')?.remove();
    vi.restoreAllMocks();
  });

  it('mounts in a closed shadow root and removes itself when the session returns idle', () => {
    const overlay = new TranslationProgressOverlay(document, {
      onStop: vi.fn(),
      onRetry: vi.fn(),
      onRestore: vi.fn(),
    });

    overlay.update({
      state: 'translating',
      total: 10,
      translated: 4,
      failed: 0,
      failureDetails: {},
      message: '正在翻译 4 / 10…',
    });

    const host = document.querySelector<HTMLElement>('[data-domlingo-overlay]');
    expect(host).not.toBeNull();
    expect(host?.shadowRoot).toBeNull();

    overlay.update({
      state: 'idle',
      total: 0,
      translated: 0,
      failed: 0,
      failureDetails: {},
      message: '已恢复原文。',
    });
    expect(document.querySelector('[data-domlingo-overlay]')).toBeNull();
  });

  it('shows and invokes retry only when failed nodes remain', () => {
    const shadow = captureShadow();
    const onRetry = vi.fn();
    const overlay = new TranslationProgressOverlay(document, {
      onStop: vi.fn(),
      onRetry,
      onRestore: vi.fn(),
    });

    overlay.update({
      state: 'completed',
      total: 10,
      translated: 8,
      failed: 2,
      failureDetails: { INVALID_RESPONSE: 2 },
      message: '翻译完成：成功 8，失败 2。',
    });

    const retryButton = shadow().querySelector<HTMLButtonElement>('button[data-action="retry"]');
    expect(retryButton?.hidden).toBe(false);
    expect(retryButton?.textContent).toBe('重试 2');
    expect(retryButton).toHaveAccessibleName('重试失败内容（2）');
    expect(shadow().querySelector('p')?.hidden).toBe(false);
    retryButton?.click();
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('keeps progress and actions in the bar and expands details only on demand or on a new error', () => {
    const shadow = captureShadow();
    const actions = { onStop: vi.fn(), onRestore: vi.fn(), onRetry: vi.fn() };
    const overlay = new TranslationProgressOverlay(document, actions);
    const running: PageTranslationStatus = {
      state: 'translating',
      total: 10,
      translated: 4,
      failed: 0,
      failureDetails: {},
      message: '正在翻译 4 / 10…',
    };
    overlay.update(running);
    const button = (selector: string) => shadow().querySelector<HTMLButtonElement>(selector)!;
    const toggle = button('.status-toggle');
    const details = shadow().getElementById(toggle.getAttribute('aria-controls')!)!;
    expect(shadow().querySelector('.count')).toHaveTextContent('4/10');
    expect(details.hidden).toBe(true);
    expect(button('[data-action="retry"]').hidden).toBe(true);
    expect(button('[data-action="stop"]')).toHaveAccessibleName('停止翻译');
    button('[data-action="stop"]').click();
    button('[data-action="restore"]').click();
    expect(actions.onStop).toHaveBeenCalledOnce();
    expect(actions.onRestore).toHaveBeenCalledOnce();

    toggle.click();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    overlay.update({ ...running, translated: 5, message: '正在翻译 5 / 10…' });
    expect(details.hidden).toBe(false);
    expect(details).toHaveTextContent('正在翻译 5 / 10…');
    toggle.click();
    const error: PageTranslationStatus = {
      ...running,
      state: 'error',
      failed: 6,
      message: '服务限流。',
    };
    overlay.update(error);
    expect(details.hidden).toBe(false);
    expect(details).toHaveTextContent('服务限流。');
    toggle.click();
    overlay.update(error);
    expect(details.hidden).toBe(true);
    overlay.update({ ...running, state: 'completed', watchingChanges: true, translated: 10 });
    expect(button('[data-action="stop"]')).toHaveAccessibleName('停止自动补译');
    expect(shadow().querySelector<HTMLElement>('.track')!.hidden).toBe(true);
  });
});
