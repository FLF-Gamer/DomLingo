import { resolve } from 'node:path';
import { chromium, expect, test } from '@playwright/test';
import { USAGE_STORAGE_KEY, type ProviderUsage } from '../../src/storage/translation-usage';

test('the native toolbar popup stays compact as token usage changes', async () => {
  const extension = resolve('.output/chrome-mv3');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    viewport: null,
    args: [
      '--window-size=1152,850',
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const inspector = await context.newPage();
    await inspector.goto(await worker.evaluate(() => chrome.runtime.getURL('options.html')));
    await (await context.newPage()).bringToFront();
    const seed = (records: ProviderUsage) =>
      worker.evaluate(({ key, records }) => chrome.storage.local.set({ [key]: records }), {
        key: USAGE_STORAGE_KEY,
        records,
      });
    const measure = () =>
      inspector.evaluate(() => {
        const popup = chrome.extension.getViews({ type: 'popup' })[0];
        if (!popup) return null;
        const doc = popup.document;
        const root = doc.getElementById('root')!;
        const settings = doc.querySelector('.settings-button')?.getBoundingClientRect();
        const primary = doc.querySelector('.primary-button')?.getBoundingClientRect();
        const actions = [...doc.querySelectorAll('.actions > button')].map((button) =>
          button.getBoundingClientRect(),
        );
        const lastProvider = doc
          .querySelector('.token-providers li:last-child')
          ?.getBoundingClientRect();
        const metrics = [...doc.querySelectorAll('.token-usage > dl dd')];
        return {
          width: popup.innerWidth,
          compactHeight: popup.innerHeight <= 205 && root.scrollHeight <= root.clientHeight + 1,
          compactButton:
            !!primary &&
            primary.width > 0 &&
            primary.width <= 110 &&
            primary.height >= 24 &&
            primary.height <= 30,
          oneRow: actions.length === 3 && actions.every((button) => button.top === primary?.top),
          tutorialVisible: /右键|点击“翻译当前页面”开始/.test(doc.body.innerText),
          fitsWidth:
            doc.documentElement.scrollWidth <= popup.innerWidth &&
            root.scrollWidth <= root.clientWidth,
          settingsVisible:
            !!settings && settings.top >= -1 && settings.bottom <= popup.innerHeight + 1,
          lastProviderVisible:
            !!lastProvider &&
            lastProvider.bottom <= popup.innerHeight + 1 &&
            lastProvider.bottom > 0,
          empty: doc.querySelector('.token-usage p')?.textContent,
          total: metrics[0]?.firstChild?.textContent,
          exactTotal: metrics[0]?.querySelector('data')?.title,
          details: doc.querySelector('details')?.open,
          numbersIntact: metrics.every((dd) => {
            const range = doc.createRange();
            range.selectNodeContents(dd.firstChild!);
            return range.getClientRects().length === 1;
          }),
        };
      });
    await worker.evaluate(() => chrome.action.openPopup());
    const compact = {
      width: 268,
      compactButton: true,
      oneRow: true,
      fitsWidth: true,
      tutorialVisible: false,
    };
    const collapsed = { ...compact, compactHeight: true, settingsVisible: true };
    await expect.poll(measure).toMatchObject({ ...collapsed, empty: '还没有翻译请求。' });
    const record = {
      requests: 1,
      total: { value: 39_600, reported: 1 },
      input: { value: 30_480, reported: 1 },
      output: { value: 9_120, reported: 1 },
    };
    await seed({ deepseek: record });
    await expect.poll(measure).toMatchObject({
      ...collapsed,
      total: '3.96万',
      exactTotal: '39,600 Token',
    });
    await seed({ deepseek: record, custom: record });
    await inspector.evaluate(() =>
      chrome.extension.getViews({ type: 'popup' })[0]!.document.querySelector('summary')!.click(),
    );
    await expect.poll(measure).toMatchObject({ ...compact, total: '7.92万', details: true });
    await inspector.evaluate(() => {
      const doc = chrome.extension.getViews({ type: 'popup' })[0]!.document;
      doc.querySelector('.token-providers li:last-child')!.scrollIntoView({ block: 'end' });
    });
    await expect
      .poll(measure)
      .toMatchObject({ ...compact, lastProviderVisible: true, details: true });
    await inspector.evaluate(() =>
      chrome.extension.getViews({ type: 'popup' })[0]!.document.querySelector('summary')!.click(),
    );
    await seed({
      deepseek: {
        requests: 1,
        input: { value: 1_234_567_890, reported: 1 },
        output: { value: 234_567_890, reported: 1 },
        total: { value: 1_469_135_780, reported: 1 },
      },
    });
    await expect.poll(measure).toMatchObject({
      ...collapsed,
      total: '14.7亿',
      exactTotal: '1,469,135,780 Token',
      numbersIntact: true,
    });
    await inspector.evaluate(() => chrome.extension.getViews({ type: 'popup' })[0]!.close());
    await expect.poll(measure).toBeNull();
    await worker.evaluate(() => chrome.action.openPopup());
    await expect.poll(measure).toMatchObject({
      ...collapsed,
      total: '14.7亿',
      exactTotal: '1,469,135,780 Token',
      numbersIntact: true,
    });
  } finally {
    await context.close();
  }
});
