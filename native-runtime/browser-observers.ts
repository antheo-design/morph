import { Dimensions, type HostInstance } from 'react-native';

/**
 * ResizeObserver and IntersectionObserver for the views of a phone, which has neither: the views that are watched are
 * measured ten times a second, and only while something is watched.
 */
const EVERY = 100;

export interface ObservedRect {
  x: number;
  y: number;
  width: number;
  height: number;
  top: number;
  left: number;
  right: number;
  bottom: number;
}

function rectOf(node: HostInstance): ObservedRect {
  const { x, y, width, height } = node.getBoundingClientRect();
  return { x, y, width, height, top: y, left: x, right: x + width, bottom: y + height };
}

const between = (left: number, top: number, right: number, bottom: number): ObservedRect => ({ x: left, y: top, width: right - left, height: bottom - top, top, left, right, bottom });

abstract class Watcher {
  private readonly targets = new Map<HostInstance, string>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  observe(node: HostInstance | null | undefined): void {
    if (!node || this.targets.has(node)) return;
    this.targets.set(node, '');
    this.timer ??= setTimeout(this.look, 0);
  }

  unobserve(node: HostInstance | null | undefined): void {
    if (node) this.targets.delete(node);
    if (!this.targets.size) this.rest();
  }

  disconnect(): void {
    this.targets.clear();
    this.rest();
  }

  private rest(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private look = (): void => {
    const changed: HostInstance[] = [];
    for (const [node, was] of this.targets) {
      const now = this.stateOf(node);
      if (now === was) continue;
      this.targets.set(node, now);
      changed.push(node);
    }
    this.timer = setTimeout(this.look, EVERY);
    if (changed.length) this.tell(changed);
  };

  protected abstract stateOf(node: HostInstance): string;
  protected abstract tell(nodes: HostInstance[]): void;
}

export interface ResizeEntry {
  target: HostInstance;
  contentRect: ObservedRect;
  borderBoxSize: readonly { inlineSize: number; blockSize: number }[];
  contentBoxSize: readonly { inlineSize: number; blockSize: number }[];
}

/** The size given is that of the whole box, border and padding with it. */
export class ResizeObserver extends Watcher {
  constructor(private readonly callback: (entries: ResizeEntry[], observer: ResizeObserver) => void) {
    super();
  }

  protected stateOf(node: HostInstance): string {
    const { width, height } = rectOf(node);
    return `${width} ${height}`;
  }

  protected tell(nodes: HostInstance[]): void {
    this.callback(
      nodes.map((target) => {
        const rect = rectOf(target);
        const size = [{ inlineSize: rect.width, blockSize: rect.height }];
        return { target, contentRect: { ...rect, x: 0, y: 0, top: 0, left: 0, right: rect.width, bottom: rect.height }, borderBoxSize: size, contentBoxSize: size };
      }),
      this,
    );
  }
}

export interface IntersectionEntry {
  target: HostInstance;
  isIntersecting: boolean;
  intersectionRatio: number;
  boundingClientRect: ObservedRect;
  /** the part of it that is seen, all 0 when none is */
  intersectionRect: ObservedRect;
  /** the screen, with the margin around it */
  rootBounds: ObservedRect | null;
  time: number;
}

export interface IntersectionOptions {
  threshold?: number | readonly number[];
  rootMargin?: string;
  /** not used: what is seen is what is on the screen */
  root?: unknown;
}

/** Whether a view is on the screen, and how much of it. */
export class IntersectionObserver extends Watcher {
  private readonly thresholds: number[];
  private readonly margin: number[];

  constructor(
    private readonly callback: (entries: IntersectionEntry[], observer: IntersectionObserver) => void,
    options: IntersectionOptions = {},
  ) {
    super();
    this.thresholds = [options.threshold ?? 0].flat().sort((a, b) => a - b);
    const [top = 0, right = top, bottom = top, left = right] = (options.rootMargin ?? '').split(/\s+/).filter(Boolean).map((part) => parseFloat(part) || 0);
    this.margin = [top, right, bottom, left];
  }

  private measure(target: HostInstance): IntersectionEntry {
    const rect = rectOf(target);
    const screen = Dimensions.get('window');
    const [top = 0, right = 0, bottom = 0, left = 0] = this.margin;
    const rootBounds = between(-left, -top, screen.width + right, screen.height + bottom);
    const [x, y] = [Math.max(rect.left, rootBounds.left), Math.max(rect.top, rootBounds.top)];
    const seen = between(x, y, Math.min(rect.right, rootBounds.right), Math.min(rect.bottom, rootBounds.bottom));
    const { width, height } = seen;
    const isIntersecting = width >= 0 && height >= 0 && rect.width + rect.height > 0;
    const area = rect.width * rect.height;
    const intersectionRatio = !isIntersecting ? 0 : area ? (width * height) / area : 1;
    return { target, isIntersecting, intersectionRatio, boundingClientRect: rect, intersectionRect: isIntersecting ? seen : between(0, 0, 0, 0), rootBounds, time: Date.now() };
  }

  protected stateOf(node: HostInstance): string {
    const { isIntersecting, intersectionRatio } = this.measure(node);
    return `${isIntersecting} ${this.thresholds.filter((t) => isIntersecting && intersectionRatio >= t).length}`;
  }

  protected tell(nodes: HostInstance[]): void {
    this.callback(nodes.map((node) => this.measure(node)), this);
  }
}
