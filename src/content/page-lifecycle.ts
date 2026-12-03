export interface PageLifecycleMonitor {
  dispose(): void;
  check(): void;
}

export type PageNavigation = 'pagination' | 'navigation' | 'pagehide';

function withoutPaging(url: URL): { resource: string; paged: boolean } {
  const query = new URLSearchParams(url.search);
  let paged = false;
  for (const name of [...query.keys()]) {
    const numeric =
      /^(?:page|page_?(?:no|num|number|index)|paged|offset)$/i.test(name) &&
      query.getAll(name).every((v) => /^\d+$/.test(v));
    if (numeric || /^(?:cursor|after|before)$/i.test(name)) {
      query.delete(name);
      paged = true;
    }
  }
  query.sort();
  const path = url.pathname.replace(/\/page\/\d+\/?$/i, '');
  return {
    resource: JSON.stringify([path.replace(/\/$/, ''), [...query]]),
    paged: paged || path !== url.pathname,
  };
}

function paginationKey(route: string) {
  const url = new URL(route);
  const hash = url.hash.replace(/^#!?/, '');
  const hashKey =
    hash.startsWith('/') && !hash.startsWith('//')
      ? withoutPaging(new URL(hash, 'https://route.invalid'))
      : { resource: hash, paged: false };
  const main = withoutPaging(url);
  return {
    key: JSON.stringify([url.origin, main.resource, hashKey.resource]),
    paged: main.paged || hashKey.paged,
  };
}

function routeKey(location: Location): string {
  const url = new URL(location.href);
  if (!/^#(?:!|\/)/.test(url.hash)) url.hash = '';
  return url.href;
}

export function monitorPageLifecycle(
  view: Window,
  onNavigation: (kind: PageNavigation) => void,
  pollIntervalMs = 250,
): PageLifecycleMonitor {
  let currentRoute = routeKey(view.location);
  let disposed = false;
  const checkUrl = (): void => {
    const nextRoute = routeKey(view.location);
    if (disposed || nextRoute === currentRoute) return;
    const previous = paginationKey(currentRoute);
    const next = paginationKey(nextRoute);
    const kind =
      (previous.paged || next.paged) && previous.key === next.key ? 'pagination' : 'navigation';
    currentRoute = nextRoute;
    onNavigation(kind);
  };
  const handlePageHide = (): void => {
    if (!disposed) onNavigation('pagehide');
  };

  view.addEventListener('popstate', checkUrl);
  view.addEventListener('hashchange', checkUrl);
  view.addEventListener('pagehide', handlePageHide);
  const safePollInterval = Number.isFinite(pollIntervalMs)
    ? Math.max(100, Math.floor(pollIntervalMs))
    : 250;
  const timer = view.setInterval(checkUrl, safePollInterval);

  return {
    check: checkUrl,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      view.clearInterval(timer);
      view.removeEventListener('popstate', checkUrl);
      view.removeEventListener('hashchange', checkUrl);
      view.removeEventListener('pagehide', handlePageHide);
    },
  };
}
