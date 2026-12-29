import { performance } from 'node:perf_hooks';
import { makeProject } from '../analyzer/deps.js';
import type { InstrumentTarget } from '../capsule/instrument/index.js';
import { startCompile } from '../utils/freshness.js';
import { makeTempDir } from '../utils/cleanup.js';
import { errorMessage, MorphError } from '../utils/errors.js';
import type { Diagnostic, EmittedFile, Status } from '../types.js';
import { compileTailwind } from '../targets/native/look/tailwind.js';
import { candidates } from '../verify/bundle.js';
import { FrameBuilder } from './bundle.js';
import type { Vendor } from './vendor.js';
import { prepareComponent, type Given, type LiveComponentOptions, type LiveFrame } from './component.js';

/** One framework's version of the component, as it is after the last edit that worked for it. */
export interface LiveVersion {
  framework: InstrumentTarget;
  /** goes up by one each time what it runs changes; 0 when nothing could be shown yet */
  version: number;
  js: string;
  css: string;
  /** the framework and the packages, a script to run before it (vendor.ts) */
  vendor: Vendor;
  status: Status;
  diagnostics: Diagnostic[];
  files: EmittedFile[];
  staying: LiveFrame['staying'];
  /** the code of each state's first value, by `Component/state`, in the version that is shown */
  firsts: Record<string, string>;
  /** why the last edit is not in it, in one sentence; null when it is */
  problem: string | null;
}

export interface LiveEdit {
  /** counts the edits, from 1 for the first look at the files */
  number: number;
  /** from the moment the edit was seen until every version was ready */
  ms: number;
  changed: InstrumentTarget[];
  /** state whose first value was edited (`Component/state`): it starts anew, as the person who edits it wants to see */
  anew: string[];
  /** why the edit could not be read at all; every version is then as it was */
  problem: string | null;
}

export interface LiveSessionOptions extends Omit<LiveComponentOptions, 'folder' | 'signal'> {
  /** called as each version is ready, before the others are */
  ready?: (version: LiveVersion) => void;
}

/**
 * A component file and what it is in each framework, kept up with its edits. Everything stays warm between edits: this
 * process, the bundlers, and what the compiler knows about the project.
 */
export class LiveSession {
  readonly versions = new Map<InstrumentTarget, LiveVersion>();
  /** the files to watch, absolute: those the component is made of, and those it names that are not there or cannot be read */
  files: string[];
  name = '';
  given: Given = { props: {}, calls: [], children: null };
  private readonly folder = makeTempDir();
  private readonly builders = new Map<InstrumentTarget, FrameBuilder>();
  private firsts: ReadonlyMap<string, string> = new Map();
  private readonly classes = new Map<string, string[]>();
  private count = 0;
  private closed = false;
  private running: Promise<LiveEdit> | null = null;
  private waiting: Promise<LiveEdit> | null = null;

  constructor(
    readonly file: string,
    private readonly options: LiveSessionOptions,
  ) {
    this.files = [file];
  }

  /** Reads the files again and rebuilds what changed. Asked while it works, it does so once more afterwards. */
  update(): Promise<LiveEdit> {
    if (this.waiting) return this.waiting;
    if (this.running) {
      this.waiting = this.running.then(() => {
        this.waiting = null;
        return this.start();
      });
      return this.waiting;
    }
    return this.start();
  }

  private start(): Promise<LiveEdit> {
    this.running = this.edit().finally(() => (this.running = null));
    return this.running;
  }

  private async edit(): Promise<LiveEdit> {
    const began = performance.now();
    const number = ++this.count;
    const done = (changed: InstrumentTarget[], anew: string[], problem: string | null): LiveEdit => ({ number, ms: Math.round(performance.now() - began), changed, anew, problem });
    if (this.closed) return done([], [], 'Live is closed.');
    startCompile();
    const changed: InstrumentTarget[] = [];
    let component;
    try {
      component = await prepareComponent(this.file, { ...this.options, folder: this.folder.dir }, async (frame, firsts) => {
        if (await this.build(frame, Object.fromEntries(firsts))) changed.push(frame.framework);
      });
    } catch (e) {
      const problem = placed(e);
      for (const version of this.versions.values()) version.problem = problem;
      return done(changed, [], problem);
    }
    this.name = component.name;
    this.given = component.given;
    this.files = component.files;
    const anew = [...component.firsts].filter(([cell, first]) => this.firsts.has(cell) && this.firsts.get(cell) !== first).map(([cell]) => cell);
    this.firsts = component.firsts;
    return done(changed, anew, null);
  }

  /** Whether what it runs has changed. */
  private async build(frame: LiveFrame, firsts: Record<string, string>): Promise<boolean> {
    const { framework, status, diagnostics, files, staying, source, problem } = frame;
    const old = this.versions.get(framework);
    const next: LiveVersion = { version: 0, js: '', css: '', vendor: { id: '', js: '', css: '' }, firsts, ...old, framework, status, diagnostics, files, staying, problem: null };
    this.versions.set(framework, next);
    if (!source) {
      next.problem = problem ?? diagnostics.find((d) => d.severity === 'error')?.message ?? 'Morph does not convert this component to this framework.';
    } else {
      try {
        let builder = this.builders.get(framework);
        if (!builder) this.builders.set(framework, (builder = new FrameBuilder()));
        const { js, css, vendor } = await builder.build(source);
        const styles = await compileTailwind({ project: makeProject(this.file, this.options), css: [] }, [...candidates(js), ...this.classesOf(vendor)]);
        const all = `${styles.css}\n${css}`;
        if (js !== next.js || all !== next.css || vendor.id !== next.vendor.id) Object.assign(next, { js, css: all, vendor, firsts, version: next.version + 1 });
      } catch (e) {
        next.problem = placed(e);
      }
    }
    if (this.closed) return false;
    this.options.ready?.(next);
    return next.version !== (old?.version ?? 0);
  }

  /** Class names in the packages: a kit of components brings its own. Read once for each script. */
  private classesOf({ id, js }: Vendor): string[] {
    let found = this.classes.get(id);
    if (!found) this.classes.set(id, (found = candidates(js)));
    return found;
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.running?.catch(() => undefined);
    await Promise.all([...this.builders.values()].map((builder) => builder.dispose()));
    this.builders.clear();
    await this.folder.dispose();
  }
}

/** What went wrong and where, in one line, from the compiler or the bundler. */
function placed(e: unknown): string {
  if (e instanceof MorphError) return e.message;
  const [first] = (e as { errors?: { text: string; location: { file: string; line: number; column: number } | null }[] }).errors ?? [];
  if (!first) return errorMessage(e);
  return first.location ? `${first.text} (${first.location.file}, line ${first.location.line})` : first.text;
}
