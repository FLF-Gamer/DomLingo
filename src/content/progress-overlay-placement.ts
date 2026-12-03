interface Point {
  x: number;
  y: number;
}

export const OVERLAY_INSET = 8;
const DRAG_THRESHOLD = 5;
const arrowSteps: Readonly<Record<string, Point | undefined>> = {
  ArrowLeft: { x: -16, y: 0 },
  ArrowRight: { x: 16, y: 0 },
  ArrowUp: { x: 0, y: -16 },
  ArrowDown: { x: 0, y: 16 },
};

export class ProgressOverlayPlacement {
  private position: Point | undefined;

  attach(panel: HTMLElement, handle: HTMLButtonElement): () => void {
    const doc = panel.ownerDocument;
    const view = doc.defaultView!;
    const viewport = doc.compatMode === 'BackCompat' ? doc.body : doc.documentElement;
    const listeners = new view.AbortController();
    const options = { signal: listeners.signal };
    let observer: ResizeObserver | undefined;
    let press: { id: number; start: Point; offset: Point; dragged: boolean } | undefined;
    let suppressClick = false;

    const constrain = ({ x, y }: Point): Point => {
      const { width, height } = panel.getBoundingClientRect();
      return {
        x: Math.max(OVERLAY_INSET, Math.min(x, viewport.clientWidth - width - OVERLAY_INSET)),
        y: Math.max(OVERLAY_INSET, Math.min(y, viewport.clientHeight - height - OVERLAY_INSET)),
      };
    };
    const display = ({ x, y }: Point) => {
      panel.style.inset = `${y}px auto auto ${x}px`;
    };
    const refit = () => {
      if (this.position) display(constrain(this.position));
    };
    const watchSize = () => {
      observer = new view.ResizeObserver(refit);
      observer.observe(panel, { box: 'border-box' });
      view.addEventListener('resize', refit, options);
    };
    const moveTo = (point: Point) => {
      if (!observer) watchSize();
      this.position = constrain(point);
      display(this.position);
    };
    if (this.position) {
      watchSize();
      refit();
    }

    handle.addEventListener(
      'pointerdown',
      (event) => {
        if (press || event.button !== 0 || !event.isPrimary) return;
        const { left, top } = panel.getBoundingClientRect();
        handle.setPointerCapture(event.pointerId);
        press = {
          id: event.pointerId,
          start: { x: event.clientX, y: event.clientY },
          offset: { x: event.clientX - left, y: event.clientY - top },
          dragged: false,
        };
        suppressClick = false;
      },
      options,
    );
    const move = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.id) return;
      if (
        !press.dragged &&
        Math.hypot(event.clientX - press.start.x, event.clientY - press.start.y) < DRAG_THRESHOLD
      )
        return;
      press.dragged = true;
      suppressClick = true;
      moveTo({ x: event.clientX - press.offset.x, y: event.clientY - press.offset.y });
    };
    const finish = (event: PointerEvent) => {
      if (event.pointerId === press?.id) press = undefined;
    };
    handle.addEventListener('pointermove', move, options);
    handle.addEventListener(
      'pointerup',
      (event) => {
        move(event);
        finish(event);
      },
      options,
    );
    handle.addEventListener('pointercancel', finish, options);
    handle.addEventListener('lostpointercapture', finish, options);
    handle.addEventListener(
      'click',
      (event) => {
        if (suppressClick && event.detail > 0) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
        suppressClick = false;
      },
      { ...options, capture: true },
    );
    handle.addEventListener(
      'keydown',
      (event) => {
        const step = arrowSteps[event.key];
        if (!step || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        const { left, top } = panel.getBoundingClientRect();
        moveTo({ x: left + step.x, y: top + step.y });
      },
      options,
    );
    return () => {
      observer?.disconnect();
      listeners.abort();
    };
  }
}
