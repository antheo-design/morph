/** What code can ask of an animation it began with `element.animate()`: the part of the browser's `Animation` a phone has. */
export interface ElementAnimation {
  readonly playState: 'idle' | 'running' | 'paused' | 'finished';
  readonly finished: Promise<ElementAnimation>;
  readonly ready: Promise<ElementAnimation>;
  currentTime: number | null;
  playbackRate: number;
  onfinish: (() => unknown) | null;
  oncancel: (() => unknown) | null;
  play(): void;
  pause(): void;
  finish(): void;
  cancel(): void;
  reverse(): void;
  persist(): void;
  commitStyles(): void;
  updatePlaybackRate(rate: number): void;
  addEventListener(type: string, handler: () => unknown): void;
  removeEventListener(type: string, handler: () => unknown): void;
}

/**
 * What `element.animate()` gives where nothing moves: an animation that has reached its end. Code that waits for the end
 * (`onfinish`, `await animation.finished`) goes on, and what it would stop, reverse or speed up is over.
 */
export class EndedAnimation implements ElementAnimation {
  readonly playState = 'finished';
  readonly finished: Promise<ElementAnimation> = Promise.resolve(this);
  readonly ready: Promise<ElementAnimation> = this.finished;
  currentTime: number | null = 0;
  playbackRate = 1;
  oncancel: (() => unknown) | null = null;
  private atEnd: (() => unknown) | null = null;

  get onfinish(): (() => unknown) | null {
    return this.atEnd;
  }

  set onfinish(handler: (() => unknown) | null) {
    this.atEnd = handler;
    if (handler) void this.finished.then(() => this.atEnd === handler && handler());
  }

  addEventListener(type: string, handler: () => unknown): void {
    if (type === 'finish') void this.finished.then(handler);
  }

  removeEventListener(): void {}
  play(): void {}
  pause(): void {}
  finish(): void {}
  cancel(): void {}
  reverse(): void {}
  persist(): void {}
  commitStyles(): void {}
  updatePlaybackRate(rate: number): void {
    this.playbackRate = rate;
  }
}
