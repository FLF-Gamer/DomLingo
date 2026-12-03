import { afterEach, expect, it, vi } from 'vitest';
import { PageTranslationSession } from '../../src/content/translation-session';
import type { CancelSessionMessage, TranslateBatchMessage } from '../../src/messaging/protocol';

const options = { concurrency: 2, batchCharacterLimit: 2000, dynamicTranslationEnabled: true };
const first = 'This initial English paragraph is long enough to identify the article.';
const next = 'Another paragraph appears when the reader asks to see more.';
const later = 'Fresh content replaces the previous page in the same position.';
let session: PageTranslationSession;
const pause = (ms = 420) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const wait = (assert: () => void) => vi.waitFor(assert, { timeout: 2500, interval: 20 });

function answer(m: TranslateBatchMessage) {
  return {
    ok: true,
    result: {
      translations: m.payload.blocks.flatMap((b) =>
        b.segments.map((s) => ({ id: s.id, text: '译：' + s.text })),
      ),
      failedIds: [],
      failures: [],
    },
  };
}

function setup(reply: (m: TranslateBatchMessage) => unknown = answer) {
  document.body.innerHTML = `<main><p id="first">${first}</p></main><aside></aside>`;
  const batches: string[][] = [];
  const send = vi.fn(async (m: CancelSessionMessage | TranslateBatchMessage) => {
    if (m.type === 'CANCEL_SESSION') return { ok: true };
    batches.push(m.payload.blocks.flatMap((b) => b.segments.map((s) => s.text)));
    return reply(m);
  });
  vi.stubGlobal('chrome', { runtime: { sendMessage: send } });
  session = new PageTranslationSession(document);
  return { batches, send, main: document.querySelector('main')! };
}

afterEach(() => {
  session?.restore();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('coalesces additions and edits, ignores private/excluded content and its own mixed-language writes, and restores the latest originals', async () => {
  const { batches, main } = setup();
  session.start(options);
  await wait(() =>
    expect(session.getStatus()).toMatchObject({ state: 'completed', watchingChanges: true }),
  );
  const p = document.createElement('p');
  main.append(p);
  p.textContent = 'Transient loading text.';
  p.firstChild!.nodeValue = next;
  main.insertAdjacentHTML(
    'beforeend',
    '<nav>Private menu</nav><pre>Private code</pre><div contenteditable>Private entry</div><input type="password" value="Private value">',
  );
  document.querySelector('aside')!.textContent = 'Private sidebar';
  await wait(() => expect(p.textContent).toBe('译：' + next));
  p.firstChild!.nodeValue = later;
  p.setAttribute('title', 'Read this title.');
  await wait(() => expect(p.title).toBe('译：Read this title.'));
  expect(p.textContent).toBe('译：' + later);
  await pause();
  expect(batches).toEqual([[first], [next], [later, 'Read this title.']]);
  session.restore();
  expect(p.textContent).toBe(later);
  expect(p.title).toBe('Read this title.');
  expect(main.querySelector('#first')!.textContent).toBe(first);
  p.textContent = 'Do not translate after restoring.';
  await pause();
  expect(batches).toHaveLength(3);
});

it('translates only after content is revealed and reuses the translation when a framework resets the same node to its original', async () => {
  const { batches, main } = setup();
  main.insertAdjacentHTML(
    'beforeend',
    `<details><summary>更多</summary><p>${next}</p></details><section hidden>${later}</section>`,
  );
  session.start(options);
  await wait(() => expect(session.getStatus().state).toBe('completed'));
  expect(batches).toEqual([[first]]);
  main.querySelector('details')!.open = true;
  main.querySelector('section')!.hidden = false;
  await wait(() => expect(main.querySelector('section')!.textContent).toBe('译：' + later));
  const node = main.querySelector('details p')!.firstChild!;
  expect(node.nodeValue).toBe('译：' + next);
  node.nodeValue = next;
  await wait(() => expect(node.nodeValue).toBe('译：' + next));
  expect(batches.flat()).toEqual([first, next, later]);
});

it('cancels work when the article root is removed, waits through a skeleton and ignores the old response', async () => {
  let release!: () => void;
  const { batches, send, main } = setup((m) =>
    m.payload.blocks.some((b) => b.segments.some((s) => s.text === first))
      ? new Promise((resolve) => {
          release = () => resolve(answer(m));
        })
      : answer(m),
  );
  session.start(options);
  await wait(() => expect(release).toBeDefined());
  main.remove();
  await pause();
  expect(send.mock.calls.some(([m]) => m.type === 'CANCEL_SESSION')).toBe(true);
  document.body.insertAdjacentHTML('afterbegin', `<article><p>${later}</p></article>`);
  await wait(() => expect(document.querySelector('article p')!.textContent).toBe('译：' + later));
  release();
  await pause();
  expect(batches.flat()).toEqual([first, later]);
  expect(main.textContent).toBe(first);
  expect(session.getStatus()).toMatchObject({ total: 1, translated: 1, failed: 0 });
  session.restore();
  expect(document.querySelector('article p')!.textContent).toBe(later);
});

it('queues changes during an in-flight batch and stops watching even when the page is already translated', async () => {
  let release!: () => void;
  const { batches, main } = setup((m) =>
    !release
      ? new Promise((resolve) => {
          release = () => resolve(answer(m));
        })
      : answer(m),
  );
  session.start(options);
  await wait(() => expect(release).toBeDefined());
  main.insertAdjacentHTML('beforeend', `<p>${next}</p>`);
  await pause();
  expect(batches.flat()).toEqual([first]);
  release();
  await wait(() => expect(main.lastChild!.textContent).toBe('译：' + next));
  expect(session.stop().watchingChanges).toBeUndefined();
  main.insertAdjacentHTML('beforeend', `<p>${later}</p>`);
  await pause();
  expect(batches.flat()).toEqual([first, next]);
  session.start(options);
  await wait(() => expect(main.lastChild!.textContent).toBe('译：' + later));
  expect(batches.flat()).toEqual([first, next, later]);
});

it.each(['disabled', 'selection'])(
  'does not auto-send anything after a %s translation',
  async (mode) => {
    const { batches, main } = setup();
    if (mode === 'selection') {
      const range = document.createRange();
      range.selectNodeContents(main.firstChild!);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
      session.startSelection(options);
    } else session.start({ ...options, dynamicTranslationEnabled: false });
    await wait(() => expect(session.getStatus().state).toBe('completed'));
    main.insertAdjacentHTML('beforeend', `<p>${next}</p>`);
    await pause();
    expect(batches.flat()).toEqual([first]);
    expect(session.getStatus().watchingChanges).toBeUndefined();
  },
);

it('preserves an earlier failure reason without retrying it when new content arrives', async () => {
  let fail = true;
  const { batches, main } = setup((m) =>
    fail ? { ok: false, code: 'RATE_LIMITED', message: '限流' } : answer(m),
  );
  session.start(options);
  await wait(() => expect(session.getStatus().state).toBe('error'));
  fail = false;
  main.insertAdjacentHTML('beforeend', `<p>${next}</p>`);
  await wait(() => expect(main.lastChild!.textContent).toBe('译：' + next));
  expect(session.getStatus().failureDetails).toEqual({ RATE_LIMITED: 1 });
  session.retryFailed();
  await wait(() => expect(session.getStatus().failed).toBe(0));
  await wait(() => expect(session.getStatus().state).toBe('completed'));
  expect(batches.flat()).toEqual([first, next, first]);
});

it('rebinds a replaced article with short text and reuses only whole remounted blocks with the same original context', async () => {
  const { batches, main } = setup();
  session.start(options);
  await wait(() => expect(session.getStatus().state).toBe('completed'));
  main.innerHTML = `<p>${first}</p><p>${next}</p>`;
  await wait(() => expect(main.lastChild!.textContent).toBe('译：' + next));
  expect(main.firstChild!.textContent).toBe('译：' + first);
  expect(batches.flat()).toEqual([first, next]);
  main.outerHTML = '<main><p>End.</p></main>';
  await wait(() => expect(document.querySelector('main p')!.textContent).toBe('译：End.'));
  expect(batches.flat()).toEqual([first, next, 'End.']);
  session.restore();
  expect(document.querySelector('main p')!.textContent).toBe('End.');
});

it('reuses remounted menus and both values of a live button label without sending another request', async () => {
  const { main, batches } = setup();
  const trigger = document.createElement('button');
  trigger.setAttribute('aria-label', 'Open copy menu');
  main.append(trigger);
  const open = (description = 'Read this page as plain text') => {
    trigger.setAttribute('aria-label', 'Close copy menu');
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    menu.innerHTML = `<button><span>View as Markdown</span> <span>${description}</span></button><button>Open in ChatGPT</button>`;
    main.append(menu);
    return menu;
  };
  const close = (menu: HTMLElement) => {
    menu.remove();
    trigger.setAttribute('aria-label', 'Open copy menu');
  };
  session.start(options);
  await wait(() => expect(trigger.ariaLabel).toBe('译：Open copy menu'));
  const menu = open();
  await wait(() => expect(menu.textContent).toContain('译：Open in ChatGPT'));
  expect(trigger.ariaLabel).toBe('译：Close copy menu');
  const warm = batches.length;

  close(menu);
  await wait(() => expect(trigger.ariaLabel).toBe('译：Open copy menu'));
  const another = open();
  await wait(() => expect(another.textContent).toBe(menu.textContent));
  expect(trigger.ariaLabel).toBe('译：Close copy menu');
  close(another);
  await wait(() => expect(trigger.ariaLabel).toBe('译：Open copy menu'));
  expect(batches).toHaveLength(warm);

  const changed = open('Download a file instead');
  await wait(() => expect(changed.textContent).toContain('译：Download a file instead'));
  expect(batches.slice(warm).flat()).toEqual(['View as Markdown', 'Download a file instead']);
  expect(changed.textContent).toContain('译：Open in ChatGPT');
  session.restore();
  expect(changed.textContent).not.toContain('译：');
  expect(trigger.ariaLabel).toBe('Close copy menu');
});

it('does not send cloned translated markup back to the model or lose its original on restore', async () => {
  const { batches, main } = setup();
  session.start(options);
  await wait(() => expect(session.getStatus().state).toBe('completed'));
  main.innerHTML += `<p>${next}</p>`;
  await wait(() => expect(main.lastChild!.textContent).toBe('译：' + next));
  expect(batches.flat()).toEqual([first, next]);
  session.restore();
  expect(main.firstChild!.textContent).toBe(first);
  expect(main.lastChild!.textContent).toBe(next);
});

it('reuses a valid reply if a menu was closed and recreated while the request was in flight', async () => {
  let release: (() => void) | undefined;
  const { main, batches } = setup((message) =>
    !release && message.payload.blocks.some((b) => b.segments.some((s) => s.text === next))
      ? new Promise((resolve) => {
          release = () => resolve(answer(message));
        })
      : answer(message),
  );
  session.start(options);
  await wait(() => expect(session.getStatus().state).toBe('completed'));
  const old = document.createElement('button');
  old.textContent = next;
  main.append(old);
  await wait(() => expect(release).toBeDefined());
  const fresh = old.cloneNode(true) as HTMLButtonElement;
  old.remove();
  main.append(fresh);
  release!();
  await wait(() => expect(fresh.textContent).toBe('译：' + next));
  expect(old.textContent).toBe(next);
  expect(batches.flat()).toEqual([first, next]);
  expect(session.getStatus()).toMatchObject({ failed: 0, state: 'completed' });
});

it('does not reuse a failed translation or an identical label with different context', async () => {
  let fail = true;
  const { main, batches } = setup((message) =>
    fail && message.payload.blocks.some((b) => b.segments.some((s) => s.text === 'Open'))
      ? { ok: false, code: 'RATE_LIMITED', message: '限流' }
      : answer(message),
  );
  session.start(options);
  await wait(() => expect(session.getStatus().state).toBe('completed'));
  function button(context: string) {
    const node = document.createElement('button');
    node.innerHTML = `Open <code>${context}</code>`;
    return node;
  }
  const original = button('file');
  main.append(original);
  await wait(() => expect(session.getStatus().failed).toBe(1));
  fail = false;
  const fresh = button('file');
  original.replaceWith(fresh);
  await wait(() => expect(fresh.textContent).toBe('译：Open file'));
  const same = button('file');
  fresh.replaceWith(same);
  await wait(() => expect(same.textContent).toBe('译：Open file'));
  expect(batches.flat()).toEqual([first, 'Open', 'Open']);
  const other = button('folder');
  same.replaceWith(other);
  await wait(() => expect(other.textContent).toBe('译：Open folder'));
  expect(batches.flat()).toEqual([first, 'Open', 'Open', 'Open']);
  session.restore();
  session.start(options);
  await wait(() => expect(other.textContent).toBe('译：Open folder'));
  expect(batches.flat().filter((text) => text === 'Open')).toHaveLength(4);
});
