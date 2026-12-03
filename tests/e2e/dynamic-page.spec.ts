import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { prepareTestExtension } from '../fixtures/test-extension';
import type { PopupControlMessage } from '../../src/messaging/protocol';

const initial = 'The first paragraph of this article explains how to use the library.';
const more = 'A new example is appended to the current article.';
const disclosure = 'This passage can only be read after the details are expanded.';
const pageTwo = 'The second page contains different instructions for the reader.';
const far = 'A distant paragraph enters the viewport when the reader scrolls.';
let server: Server;
let profile: string;
let context: BrowserContext;
let page: Page;
let popup: Page;
let tabId: number;
let requests: string[][];
let hold = false;
let reply: (() => void) | undefined;

function control(type: PopupControlMessage['type']) {
  return popup.evaluate((message) => chrome.runtime.sendMessage(message), {
    version: 1,
    type,
    tabId,
  });
}

async function inspectProgressBar(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const rect = async (selector: string) => {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const { nodeId } = await cdp.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '[data-domlingo-overlay]',
    });
    const { node } = await cdp.send('DOM.describeNode', { nodeId, pierce: true });
    const target = await cdp.send('DOM.querySelector', {
      nodeId: node.shadowRoots![0]!.nodeId,
      selector,
    });
    const { model } = await cdp.send('DOM.getBoxModel', target);
    return { x: model.border[0]!, y: model.border[1]!, width: model.width, height: model.height };
  };
  const center = async (selector: string) => {
    const { x, y, width, height } = await rect(selector);
    return { x: x + width / 2, y: y + height / 2 };
  };
  const click = async (selector: string) => {
    const { x, y } = await center(selector);
    await page.mouse.click(x, y);
  };
  return { rect, center, click, cdp };
}

test.beforeEach(async () => {
  requests = [];
  hold = false;
  reply = undefined;
  server = createServer(async (req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body><nav><button id="more">查看更多</button><button id="next">下一页</button></nav>
        <main><p id="body">${initial}</p><details><summary>展开</summary><p>${disclosure}</p></details></main>
        <script>
        document.querySelector('#more').onclick = () => document.querySelector('main').insertAdjacentHTML('beforeend', '<p id="added">${more}</p>');
        document.querySelector('#next').onclick = () => {
          history.pushState({}, '', '?page=2');
          const main = document.createElement('main');
          main.innerHTML = '<p id="body">${pageTwo}</p>';
          document.querySelector('main').replaceWith(main);
        };
        </script></body></html>`);
      return;
    }
    let body = '';
    for await (const chunk of req) body += String(chunk);
    const messages = JSON.parse(body).messages as { role: string; content: string }[];
    const payload = JSON.parse(messages.find((m) => m.role === 'user')!.content) as {
      blocks: { segments: { id: string; text: string }[] }[];
    };
    const segments = payload.blocks.flatMap((b) => b.segments);
    requests.push(segments.map((s) => s.text));
    const finish = () => {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          usage: { total_tokens: 31 },
          choices: [
            {
              message: {
                content: JSON.stringify({
                  translations: segments.map((s) => ({ ...s, text: '译：' + s.text })),
                }),
              },
            },
          ],
        }),
      );
    };
    if (hold) reply = finish;
    else finish();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Missing local test port');
  const origin = `http://127.0.0.1:${addr.port}`;
  profile = await mkdtemp(join(tmpdir(), 'domlingo-dynamic-page-'));
  const extension = await prepareTestExtension(profile);
  context = await chromium.launchPersistentContext(join(profile, 'browser'), {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await worker.evaluate(
    (endpoint) =>
      chrome.storage.sync.set({
        'domlingo.syncedSettings': {
          schemaVersion: 1,
          providerId: 'ollama',
          model: 'local-fixture',
          endpoint,
        },
      }),
    origin + '/v1/chat/completions',
  );
  page = await context.newPage();
  await page.goto(origin + '/article');
  tabId = await worker.evaluate(
    async (url) => (await chrome.tabs.query({})).find((t) => t.url === url)!.id!,
    page.url(),
  );
  popup = await context.newPage();
  await popup.goto(await worker.evaluate(() => chrome.runtime.getURL('popup.html')));
  await page.bringToFront();
});

test.afterEach(async () => {
  await context?.close();
  server?.closeAllConnections();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  if (profile) await rm(profile, { recursive: true, force: true });
});

test('clicking more, expanding details and paginating translate only new text and restore page two', async () => {
  await control('START_TRANSLATION');
  await expect(page.locator('#body')).toHaveText('译：' + initial);
  expect(requests.flat()).toEqual([initial]);
  await page.getByText('查看更多').click();
  await expect(page.locator('#added')).toHaveText('译：' + more);
  await page.getByText('展开').click();
  await expect(page.locator('details p')).toHaveText('译：' + disclosure);
  await page.getByText('下一页').click();
  await expect(page.locator('#body')).toHaveText('译：' + pageTwo);
  expect(requests.flat()).toEqual([initial, more, disclosure, pageTwo]);
  const usage = await popup.evaluate(
    async () =>
      (await chrome.storage.local.get('domlingo.translationUsage.v1'))[
        'domlingo.translationUsage.v1'
      ],
  );
  expect(usage).toMatchObject({ ollama: { requests: requests.length } });
  await control('STOP_TRANSLATION');
  await page.getByText('查看更多').click();
  await control('RESTORE_ORIGINAL');
  await expect(page.locator('#body')).toHaveText(pageTwo);
  await page.waitForTimeout(550);
  await expect(page.locator('#added')).toHaveText(more);
  expect(requests.flat()).toEqual([initial, more, disclosure, pageTwo]);
});

test('the in-page progress bar leaves the article visible and its controls work at compact widths', async () => {
  const testInfo = test.info();
  const viewport = { width: 640, height: 360 };
  await page.setViewportSize(viewport);
  await control('START_TRANSLATION');
  await expect(page.locator('#body')).toHaveText('译：' + initial);
  hold = true;
  await page.getByText('查看更多').click();
  await expect.poll(() => requests.flat()).toContain(more);

  const { rect, click, cdp } = await inspectProgressBar(page);
  const box = await rect('.panel');
  await testInfo.attach('progress-bounds', {
    body: JSON.stringify(box),
    contentType: 'application/json',
  });
  await page.screenshot({
    path: testInfo.outputPath('page-progress.png'),
    clip: { x: box.x - 4, y: box.y - 4, width: box.width + 8, height: box.height + 8 },
  });
  expect(box.width, JSON.stringify(box)).toBeLessThanOrEqual(220);
  expect(box.height).toBeLessThanOrEqual(40);
  expect(Math.round(viewport.width - box.x - box.width)).toBe(8);
  expect(Math.round(viewport.height - box.y - box.height)).toBe(8);
  await click('.status-toggle');
  expect((await rect('p')).height).toBeGreaterThan(0);
  await click('.status-toggle');
  expect((await rect('.panel')).height).toBe(box.height);
  const narrow = { width: 185, height: 320 };
  await page.setViewportSize(narrow);
  const wrapped = await rect('.panel');
  expect(wrapped.x).toBeGreaterThanOrEqual(0);
  expect(wrapped.width).toBeLessThanOrEqual(narrow.width - 16);
  await click('[data-action="stop"]');
  await expect.poll(async () => (await control('GET_TAB_STATUS')).status.state).toBe('stopped');
  hold = false;
  reply?.();
  await click('[data-action="retry"]');
  await expect(page.locator('#added')).toHaveText('译：' + more);
  await click('[data-action="restore"]');
  await expect(page.locator('#body')).toHaveText(initial);
  await expect(page.locator('[data-domlingo-overlay]')).toHaveCount(0);
  await cdp.detach();
});

test('dragging the status moves only the bar, keeps it reachable, and remembers only this document', async () => {
  const viewport = { width: 640, height: 360 };
  await page.setViewportSize(viewport);
  hold = true;
  await control('START_TRANSLATION');
  await expect.poll(() => requests.length).toBe(1);
  const { rect, center, click, cdp } = await inspectProgressBar(page);
  const drag = async (dx: number, dy: number) => {
    const { x, y } = await center('.status-toggle');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await page.mouse.up();
  };
  const first = await rect('.panel');
  await drag(80 - first.x, 64 - first.y);
  const moved = await rect('.panel');
  expect(moved.x).toBeCloseTo(80, 0);
  expect(moved.y).toBeCloseTo(64, 0);
  expect(moved.height).toBe(first.height);
  expect((await control('GET_TAB_STATUS')).status.state).toBe('translating');

  await drag(2, 1);
  expect((await rect('p')).height).toBeGreaterThan(0);
  await page.keyboard.press('Enter');
  expect((await rect('.panel')).height).toBe(first.height);
  await page.keyboard.press('ArrowRight');
  const placed = await rect('.panel');
  expect(placed.x).toBeCloseTo(moved.x + 16, 0);
  expect(placed.y).toBe(moved.y);
  hold = false;
  reply!();
  await expect(page.locator('#body')).toHaveText('译：' + initial);
  expect(await rect('.panel')).toMatchObject({ x: placed.x, y: placed.y });
  await click('[data-action="restore"]');
  await expect(page.locator('[data-domlingo-overlay]')).toHaveCount(0);
  await control('START_TRANSLATION');
  await expect(page.locator('#body')).toHaveText('译：' + initial);
  expect(await rect('.panel')).toMatchObject({ x: placed.x, y: placed.y });

  const handle = await center('.status-toggle');
  await drag(viewport.width - 1 - handle.x, viewport.height - 1 - handle.y);
  await page.setViewportSize({ width: 242, height: 160 });
  const inside = async () => {
    const { x, y, width, height } = await rect('.panel');
    return x >= 7 && y >= 7 && x + width <= 235 && y + height <= 153;
  };
  await expect.poll(inside).toBe(true);
  await click('.status-toggle');
  expect((await rect('p')).height).toBeGreaterThan(0);
  await expect.poll(inside).toBe(true);
  await page.setViewportSize(viewport);
  await expect
    .poll(async () => {
      const { x, y, width, height } = await rect('.panel');
      return {
        right: Math.round(viewport.width - x - width),
        bottom: Math.round(viewport.height - y - height),
      };
    })
    .toEqual({ right: 8, bottom: 8 });
  const edgeHandle = await center('.status-toggle');
  await drag(1 - edgeHandle.x, 1 - edgeHandle.y);
  expect(await rect('.panel')).toMatchObject({ x: 8, y: 8 });
  await page.reload();
  await control('START_TRANSLATION');
  await expect(page.locator('#body')).toHaveText('译：' + initial);
  const fresh = await rect('.panel');
  expect(Math.round(viewport.width - fresh.x - fresh.width)).toBe(8);
  expect(Math.round(viewport.height - fresh.y - fresh.height)).toBe(8);
  await cdp.detach();
});

test('offscreen additions wait until near the screen; unrelated routes reject late writes even with the same DOM node', async () => {
  await control('START_TRANSLATION');
  await expect(page.locator('#body')).toHaveText('译：' + initial);
  await page.evaluate((text) => {
    const p = document.createElement('p');
    p.id = 'far';
    p.style.marginTop = '6000px';
    p.textContent = text;
    document.querySelector('main')!.append(p);
  }, far);
  await page.waitForTimeout(550);
  expect(requests.flat()).toEqual([initial]);
  hold = true;
  await page.locator('#far').scrollIntoViewIfNeeded();
  await expect.poll(() => requests.flat()).toContain(far);
  await page.evaluate(() => {
    history.pushState({}, '', '/different-article');
    document
      .querySelector('main')!
      .insertAdjacentHTML('beforeend', '<p>Private unrelated article.</p>');
  });
  reply!();
  await expect.poll(async () => (await control('GET_TAB_STATUS')).status.state).toBe('stopped');
  await page.waitForTimeout(450);
  await expect(page.locator('#far')).toHaveText(far);
  expect(requests.flat()).toEqual([initial, far]);
});
