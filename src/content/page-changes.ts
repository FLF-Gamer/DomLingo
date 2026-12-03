import { isElementVisible, isExcludedElement } from './content-rules';
import type { ScanRegion } from './source-collector';

const TEXT_ATTRIBUTES = ['placeholder', 'alt', 'title', 'aria-label', 'value'];
const VISIBILITY_ATTRIBUTES = [
  'hidden',
  'aria-hidden',
  'class',
  'style',
  'open',
  'translate',
  'contenteditable',
];
const DEBOUNCE_MS = 300;
const MAX_REGIONS = 96;
export interface PageChanges {
  regions: ScanRegion[];
  findRoot: boolean;
}

interface Callbacks {
  checkRoute(): void;
  isBusy(): boolean;
  isKnown(node: Node, value: string | null, attribute?: string): boolean;
  rebindNode(previous: Node, replacement: Node): void;
  rootLost(): void;
  scan(changes: PageChanges): Promise<void>;
}

export class PageChangeMonitor {
  private readonly mutations: MutationObserver;
  private readonly nearby: IntersectionObserver | undefined;
  private readonly deferred = new Set<HTMLElement>();
  private readonly regions = new Set<ScanRegion>();
  private root: HTMLElement | undefined;
  private anchor:
    { id: string; tag: string; landmark: boolean; parent?: WeakRef<HTMLElement> } | undefined;
  private findRoot = false;
  private cleanup = false;
  private running = false;
  private disposed = false;
  private timer: number | undefined;
  private started = 0;

  constructor(
    private readonly document: Document,
    root: HTMLElement,
    private readonly callbacks: Callbacks,
  ) {
    this.bind(root);
    this.mutations = new MutationObserver((changes) => this.changed(changes));
    this.mutations.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...TEXT_ATTRIBUTES, ...VISIBILITY_ATTRIBUTES],
    });
    this.nearby =
      typeof IntersectionObserver === 'undefined'
        ? undefined
        : new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                const element = entry.target as HTMLElement;
                if (!entry.isIntersecting || !this.deferred.delete(element)) continue;
                this.nearby?.unobserve(element);
                if (this.root?.contains(element)) this.add(element);
              }
              this.wake();
            },
            { rootMargin: '100% 0px' },
          );
  }

  bind(root: HTMLElement): void {
    this.root = root;
    this.anchor = {
      id: root.id,
      tag: root.tagName,
      landmark: root.matches('main,article,[role="main"]'),
      ...(root.parentElement ? { parent: new WeakRef(root.parentElement) } : {}),
    };
    this.findRoot = false;
  }

  replacementRoot(): HTMLElement | undefined {
    const anchor = this.anchor;
    if (!anchor) return;
    const eligible = (el: Element | null): el is HTMLElement =>
      el instanceof HTMLElement &&
      el.tagName === anchor.tag &&
      !isExcludedElement(el) &&
      isElementVisible(el);
    const byId = anchor.id ? this.document.getElementById(anchor.id) : null;
    if (eligible(byId)) return byId;
    const parent = anchor.parent?.deref();
    if (!anchor.landmark || !parent?.isConnected) return;
    const matches = [...parent.children].filter(
      (el) => el.matches('main,article,[role="main"]') && eligible(el),
    );
    return matches.length === 1 ? (matches[0] as HTMLElement) : undefined;
  }

  rescan(): void {
    if (this.root) this.add(this.root);
    else this.findRoot = true;
    this.wake();
  }

  private lostRoot(): void {
    this.root = undefined;
    this.findRoot = true;
    this.regions.clear();
    this.nearby?.disconnect();
    this.deferred.clear();
    this.callbacks.rootLost();
  }

  private add(region: ScanRegion): void {
    if (!this.root || this.regions.has(this.root)) return;
    if (this.regions.size >= MAX_REGIONS || region === this.root) {
      this.regions.clear();
      this.regions.add(this.root);
    } else this.regions.add(region);
  }

  private changed(changes: MutationRecord[]): void {
    this.callbacks.checkRoute();
    if (this.disposed) return;
    // innerHTML += recreates even the unchanged, already-translated siblings.
    const root = this.root;
    if (root)
      for (const change of changes) {
        if (change.type !== 'childList' || !change.addedNodes.length || !change.removedNodes.length)
          continue;
        const inside = root.contains(change.target);
        for (let i = 0; i < Math.min(change.removedNodes.length, change.addedNodes.length); i++) {
          const before = change.removedNodes[i]!,
            after = change.addedNodes[i]!;
          if (
            (!inside && !before.contains(root)) ||
            before.isConnected ||
            !after.isConnected ||
            !before.isEqualNode(after)
          )
            continue;
          const oldNodes = this.document.createTreeWalker(
            before,
            NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
          );
          const newNodes = this.document.createTreeWalker(
            after,
            NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
          );
          do {
            this.callbacks.rebindNode(oldNodes.currentNode, newNodes.currentNode);
          } while (oldNodes.nextNode() && newNodes.nextNode());
        }
      }
    if (this.root && !this.root.isConnected) this.lostRoot();
    let relevant = false;
    for (const change of changes) {
      const target = change.target;
      const parent = target instanceof HTMLElement ? target : target.parentElement;
      if (!parent || parent.closest('[data-domlingo-overlay]')) continue;
      if (!this.root) {
        if (change.type !== 'childList' || change.addedNodes.length)
          this.findRoot = relevant = true;
        continue;
      }
      const field = change.attributeName;
      if (
        change.type === 'attributes' &&
        field &&
        VISIBILITY_ATTRIBUTES.includes(field) &&
        parent.contains(this.root)
      ) {
        if (isExcludedElement(this.root) || !isElementVisible(this.root)) this.lostRoot();
        else this.add(this.root);
        relevant = true;
        continue;
      }
      if (!this.root.contains(target) || isExcludedElement(parent)) continue;
      if (change.type === 'childList') {
        if (change.removedNodes.length) this.cleanup = relevant = true;
        for (const node of change.addedNodes) {
          if (node instanceof HTMLElement || (node instanceof Text && node.data.trim())) {
            this.add(node);
            relevant = true;
          }
        }
      } else if (change.type === 'characterData' && target instanceof Text) {
        if (this.callbacks.isKnown(target, target.data)) continue;
        this.add(target);
        relevant = true;
      } else if (field && target instanceof HTMLElement) {
        if (
          TEXT_ATTRIBUTES.includes(field) &&
          this.callbacks.isKnown(target, target.getAttribute(field), field)
        )
          continue;
        this.add(target);
        relevant = true;
      }
    }
    if (relevant || this.findRoot) this.wake(true);
  }

  wake(debounce = false): void {
    if (this.disposed || this.running || (!this.regions.size && !this.findRoot && !this.cleanup))
      return;
    const view = this.document.defaultView!;
    if (this.timer !== undefined) {
      if (!debounce) return;
      view.clearTimeout(this.timer);
    } else this.started = Date.now();
    this.timer = view.setTimeout(
      () => {
        this.timer = undefined;
        this.callbacks.checkRoute();
        if (this.disposed || this.callbacks.isBusy()) return;
        const findRoot = this.findRoot;
        const cleanup = this.cleanup;
        this.findRoot = this.cleanup = false;
        const candidates = [...this.regions];
        this.regions.clear();
        if (cleanup)
          for (const element of this.deferred) {
            if (!this.root?.contains(element)) {
              this.nearby?.unobserve(element);
              this.deferred.delete(element);
            }
          }
        const regions = candidates.filter((node) => {
          if (
            !this.root?.contains(node) ||
            candidates.some((other) => other !== node && other.contains(node))
          )
            return false;
          const element = node instanceof HTMLElement ? node : node.parentElement;
          if (element && this.nearby && this.deferred.size < MAX_REGIONS) {
            const rect = element.getBoundingClientRect();
            if (rect.bottom < -view.innerHeight || rect.top > view.innerHeight * 2) {
              this.deferred.add(element);
              this.nearby.observe(element);
              return false;
            }
          }
          return true;
        });
        if (!regions.length && !findRoot && !cleanup) return;
        this.running = true;
        void this.callbacks.scan({ regions, findRoot }).finally(() => {
          this.running = false;
          this.wake();
        });
      },
      Math.max(0, Math.min(DEBOUNCE_MS, 1200 - (Date.now() - this.started))),
    );
  }

  dispose(): void {
    this.disposed = true;
    this.document.defaultView?.clearTimeout(this.timer);
    this.mutations.disconnect();
    this.nearby?.disconnect();
    this.deferred.clear();
    this.regions.clear();
  }
}
