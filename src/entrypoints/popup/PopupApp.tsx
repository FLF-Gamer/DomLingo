import { useEffect, useState } from 'react';

import type {
  PageTranslationStatus,
  PopupControlMessage,
  TranslationControlResponse,
} from '../../messaging/protocol';
import { PRODUCT_FULL_NAME } from '../../shared/product';
import { TranslationUsage } from './TranslationUsage';

const INITIAL_STATUS: PageTranslationStatus = {
  state: 'idle',
  total: 0,
  translated: 0,
  failed: 0,
  failureDetails: {},
  message: '',
};

export function PopupApp() {
  const [tabId, setTabId] = useState<number>();
  const [status, setStatus] = useState<PageTranslationStatus>(INITIAL_STATUS);
  const [provider, setProvider] = useState('模型配置');
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [isPdf, setIsPdf] = useState(false);

  const openSettings = () => {
    void browser.runtime.openOptionsPage();
  };

  const applyResponse = (response: TranslationControlResponse | undefined) => {
    if (!response) {
      setStatus({ ...INITIAL_STATUS, state: 'error', message: '扩展后台没有响应。' });
      return;
    }
    if (!response.ok) {
      setStatus({ ...INITIAL_STATUS, state: 'error', message: response.message });
      return;
    }

    setStatus(response.status);
    setProvider(response.providerLabel);
    setModel(response.model);
    setIsPdf(response.pageKind === 'pdf');
  };

  const sendControl = async (type: PopupControlMessage['type'], targetTabId = tabId) => {
    if (targetTabId === undefined) return;
    const message = { version: 1, type, tabId: targetTabId } as PopupControlMessage;
    applyResponse((await browser.runtime.sendMessage(message)) as TranslationControlResponse);
  };

  useEffect(() => {
    let active = true;
    let currentTabId: number | undefined;

    const refresh = async () => {
      if (!active || currentTabId === undefined) return;
      try {
        const message: PopupControlMessage = {
          version: 1,
          type: 'GET_TAB_STATUS',
          tabId: currentTabId,
        };
        const response = (await browser.runtime.sendMessage(message)) as TranslationControlResponse;
        if (active) applyResponse(response);
      } catch {
        if (active) {
          setStatus({ ...INITIAL_STATUS, state: 'error', message: '无法读取当前页面状态。' });
        }
      }
    };

    void browser.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
      if (!active) return;
      currentTabId = tabs[0]?.id;
      setTabId(currentTabId);
      if (currentTabId === undefined) {
        setStatus({ ...INITIAL_STATUS, state: 'error', message: '没有找到当前标签页。' });
        return;
      }
      void refresh();
    });

    const interval = window.setInterval(() => void refresh(), 750);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);

  const runAction = async (type: PopupControlMessage['type']) => {
    try {
      setBusy(true);
      await sendControl(type);
    } catch {
      setStatus({ ...INITIAL_STATUS, state: 'error', message: '操作失败，请重新打开扩展。' });
    } finally {
      setBusy(false);
    }
  };

  const isTranslating = status.state === 'scanning' || status.state === 'translating';
  const hasTranslations = status.translated > 0;
  const hasFailures = status.failed > 0;
  const processed = status.translated + status.failed;
  const statusLabel = isTranslating
    ? `翻译中 ${processed} / ${status.total}`
    : status.state === 'completed'
      ? '翻译完成'
      : status.state === 'stopped'
        ? '翻译已停止'
        : status.state === 'error'
          ? '需要处理'
          : '';
  const modelLabel = model ? `${provider} / ${model}` : provider;

  return (
    <main className="popup-shell">
      <header className="popup-header">
        <img className="brand-mark" src="/icons/icon-32.png" alt="" width={28} height={28} />
        <div>
          <h1>{PRODUCT_FULL_NAME}</h1>
          <p title={modelLabel}>{modelLabel}</p>
        </div>
        <button
          type="button"
          className="settings-button"
          aria-label="打开设置"
          title="打开设置"
          onClick={openSettings}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path
              d="m9.4 4 .6-2h4l.6 2 1.8 1 2.1-.5 2 3.4-1.5 1.5v2.2l1.5 1.6-2 3.4-2.1-.5-1.8 1-.6 2h-4l-.6-2-1.8-1-2.1.5-2-3.4L5 11.6V9.4L3.5 7.9l2-3.4 2.1.5Z"
              transform="translate(0 1.5)"
            />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </button>
      </header>

      <div className="actions" aria-label="翻译操作">
        {isTranslating || (status.watchingChanges && !hasFailures) ? (
          <button
            type="button"
            className="primary-button primary-button--stop"
            disabled={busy}
            onClick={() => void runAction('STOP_TRANSLATION')}
          >
            {isTranslating ? '停止翻译' : '停止自动补译'}
          </button>
        ) : (
          <button
            type="button"
            className="primary-button"
            disabled={busy || tabId === undefined}
            onClick={() =>
              isPdf && tabId !== undefined
                ? void chrome.sidePanel
                    .open({ tabId })
                    .then(() => window.close())
                    .catch(() => {
                      setStatus({
                        ...INITIAL_STATUS,
                        state: 'error',
                        message: '无法打开译文侧栏，请重新加载扩展。',
                      });
                    })
                : void runAction(hasFailures ? 'RETRY_FAILED_TRANSLATION' : 'START_TRANSLATION')
            }
          >
            {isPdf
              ? '查看 PDF 译文'
              : hasFailures
                ? `重试失败内容（${status.failed}）`
                : '翻译当前页面'}
          </button>
        )}
        {!isTranslating && status.watchingChanges && hasFailures && (
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => void runAction('STOP_TRANSLATION')}
          >
            停止自动补译
          </button>
        )}
        <button
          type="button"
          className="secondary-button"
          disabled={busy || !hasTranslations}
          onClick={() => void runAction('RESTORE_ORIGINAL')}
        >
          恢复原文
        </button>
        <button
          type="button"
          className="secondary-button pdf-button"
          aria-label="打开 PDF 框选阅读器"
          title="打开 PDF 框选阅读器"
          disabled={busy || tabId === undefined}
          onClick={() => void runAction('OPEN_PDF_READER')}
        >
          PDF 框选
        </button>
      </div>

      {(statusLabel || status.message) && (
        <section className={`status-card status-card--${status.state}`} aria-live="polite">
          <span className="status-dot" aria-hidden="true" />
          <div>
            {statusLabel && <strong>{statusLabel}</strong>}
            {status.message && <p>{status.message}</p>}
          </div>
        </section>
      )}

      <TranslationUsage />
    </main>
  );
}
