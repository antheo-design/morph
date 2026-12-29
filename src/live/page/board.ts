import { without } from '../../capsule/without.js';
import type { RunningComponent } from '../../capsule/runtime/drive.js';
import { ONLY_ACTIONS } from '../../capsule/runtime/store.js';
import type { Capsule, CapsuleLeft } from '../../capsule/types.js';
import type { VersionNews } from './messages.js';

/** A place that one version of the component is shown in: a frame of the page, made for that version and thrown away after it. */
export interface Stage {
  /** Starts the component in it, going on from a capsule. Fails when the component does. */
  start: (capsule: Capsule | null) => Promise<RunningComponent>;
  /** It is what people see from now on. */
  show: () => void;
  remove: () => void;
}

export interface PaneOptions {
  /** Loads a version's scripts into a new stage, which nobody sees yet. */
  open: (news: VersionNews) => Promise<Stage>;
  /** Told why the newest version is not shown (null when it is) and what did not come along. */
  report: (problem: string | null, left: CapsuleLeft[]) => void;
}

/**
 * One framework's version of the component on the page. A new version takes over from the running one with its state, and
 * only once it runs: until then, and when it fails, the old one stays where it was.
 */
export class Pane {
  private now: { stage: Stage; running: RunningComponent; news: VersionNews } | null = null;
  /** one thing at a time: a version that starts must not be packed or replaced halfway */
  private work: Promise<unknown> = Promise.resolve();
  private newest: VersionNews | null = null;
  private wanted: Capsule | null = null;

  constructor(private readonly options: PaneOptions) {}

  get shown(): boolean {
    return this.now !== null;
  }

  pack(): Capsule | null {
    return this.now?.running.pack() ?? null;
  }

  /** Shows a version. Asked for several while one starts, it goes straight to the last. */
  bring(news: VersionNews): Promise<void> {
    this.newest = news;
    return this.next(() => (this.newest === news && news.version !== this.now?.news.version ? this.replace(news, this.pack()) : undefined));
  }

  /** Takes a state. Asked again before it got to it, it takes only the last. */
  take(capsule: Capsule): Promise<void> {
    this.wanted = capsule;
    return this.next(async () => {
      if (this.wanted !== capsule || !this.now) return;
      this.wanted = null;
      const stuck = await this.now.running.follow(capsule);
      // a reducer's state is changed by its own actions only; a new start brings it
      if (stuck.some((left) => left.why === ONLY_ACTIONS)) await this.replace(this.now.news, capsule);
      else this.options.report(null, stuck);
    });
  }

  close(): Promise<void> {
    this.newest = null;
    return this.next(async () => {
      const old = this.now;
      this.now = null;
      await old?.running.close();
      old?.stage.remove();
    });
  }

  private async replace(news: VersionNews, capsule: Capsule | null): Promise<void> {
    const old = this.now;
    // a first value that was edited is what the person wants to see
    const known = old?.news.firsts ?? news.firsts;
    const edited = new Set(Object.keys(news.firsts).filter((cell) => cell in known && known[cell] !== news.firsts[cell]));
    let stage: Stage | null = null;
    try {
      stage = await this.options.open(news);
      const running = await stage.start(capsule && without(capsule, edited));
      this.now = { stage, running, news };
      stage.show();
      this.options.report(null, running.left);
    } catch (e) {
      stage?.remove();
      this.options.report(e instanceof Error ? e.message : String(e), []);
      return;
    }
    // the old one may fail as it leaves; the new one is there already
    await old?.running.close().catch(() => undefined);
    old?.stage.remove();
  }

  private next(run: () => void | Promise<void>): Promise<void> {
    const done = this.work.then(run);
    this.work = done.catch(() => undefined);
    return done;
  }
}

export interface BoardOptions {
  /** Tells the other windows how the component stands in the one that is used. */
  tell?: (capsule: Capsule) => void;
}

/** All versions on the page, kept in step: what a person does in one of them happens to the state of all. */
export class Board {
  readonly panes = new Map<string, Pane>();
  /** off: each goes its own way, and one can hand its state to the others */
  together = true;
  /** the one a person used last, and when */
  private used: string | null = null;
  private at = 0;
  private told = '';

  constructor(private readonly options: BoardOptions = {}) {}

  /** A person did something in a version: from now on the others follow it. */
  touch(framework: string, now = performance.now()): void {
    this.used = framework;
    this.at = now;
  }

  /**
   * Looks whether the used version has changed, and hands its state on. Called with every frame of the page; it looks only
   * for as long as an answer to what a person did may still be on its way, so a page nobody uses does nothing.
   */
  step(now = performance.now()): void {
    if (this.together && this.used !== null && now - this.at < ANSWER) this.handOn(this.used, false);
  }

  /**
   * Once in a while the others are set right even if nothing changed in the used one: timers run in each version on their
   * own, and one of them may have changed something meanwhile.
   */
  setRight(): void {
    if (this.together && this.used !== null) this.handOn(this.used, true);
  }

  /** Gives the state of one version to all others, here and in the other windows. */
  handOn(framework: string, always = true): void {
    const capsule = this.panes.get(framework)?.pack();
    if (!capsule) return;
    const said = stateText(capsule);
    const fresh = said !== this.told;
    if (!fresh && !always) return;
    this.told = said;
    for (const [other, pane] of this.panes) if (other !== framework) void pane.take(capsule);
    if (fresh) this.options.tell?.(capsule);
  }

  /** Another window was used: every version here follows. One that was `sent` here comes also when each goes its own way. */
  hear(capsule: Capsule, sent = false): void {
    if (!this.together && !sent) return;
    this.used = null;
    this.told = stateText(capsule);
    for (const pane of this.panes.values()) void pane.take(capsule);
  }
}

/** How long after a person's last move a version is looked at with every frame, ms; later changes wait for `setRight`. */
const ANSWER = 1500;

/** A capsule without the moment it was packed at, to see whether anything changed. */
const stateText = ({ instances, elements, things }: Capsule): string => JSON.stringify([instances, elements, things]);
