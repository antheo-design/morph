import { alike, kindOf, type Gives } from './gives.js';

/**
 * What files give to each other where no type says it: the values under a context, and the arguments of a composable.
 * It is found by reading the files that give, again until nothing new is told, because what one gives can be made of what
 * it was given itself.
 */
export class Told {
  /** by a context's name, or a composable and the number of its parameter; then by the place in the files that gives */
  private readonly all = new Map<string, Map<string, Gives>>();
  private state: 'new' | 'reading' | 'known' = 'new';

  /** `givers`: the files to read. `forget`: drops what was concluded while not everything was known. */
  constructor(private readonly givers: () => string[], private readonly read: (file: string) => void, private readonly forget: () => void) {}

  /** Keeps what stands at one place, as it is read. */
  note(what: string, site: string, gives: Gives): void {
    const places = this.all.get(what) ?? new Map<string, Gives>();
    this.all.set(what, places.set(site, gives));
  }

  /** What every place gives; null when there is none, or a ref in one is none in another. `typed`: as for `alike`. */
  ask(what: string, typed: boolean): Gives | null {
    if (this.state === 'new') this.learn();
    const [first, ...others] = this.all.get(what)?.values() ?? [];
    return first ? others.reduce<Gives | null>((all, one) => all && alike(all, one, typed), first) : null;
  }

  /** The refs to elements that one of the places keeps as state, by their names in what is given; `''` for the thing itself. */
  asState(what: string): Set<string> {
    if (this.state === 'new') this.learn();
    const out = new Set<string>();
    for (const gives of this.all.get(what)?.values() ?? []) {
      for (const [key, inner] of gives.is === 'object' ? gives.members : [['', gives] as const]) if (inner.is === 'ref' && inner.page) out.add(key);
    }
    return out;
  }

  /**
   * Whether places give it, and one a ref where another gives none, or keeps an element in another way. Where a type says
   * which are refs, only the second matters.
   */
  isApart(what: string, typed: boolean): boolean {
    if (!typed) return this.ask(what, false) === null && (this.all.get(what)?.size ?? 0) > 0;
    if (this.state === 'new') this.learn();
    const kept = new Map<string, boolean>();
    for (const gives of this.all.get(what)?.values() ?? []) {
      for (const [key, inner] of gives.is === 'object' ? gives.members : [['', gives] as const]) {
        if (inner.is !== 'ref') continue;
        if (kept.has(key) && kept.get(key) !== inner.element) return true;
        kept.set(key, inner.element);
      }
    }
    return false;
  }

  private learn(): void {
    this.state = 'reading';
    const files = this.givers();
    for (let round = 0, before = ''; round <= files.length + 1; round++) {
      this.forget();
      files.forEach(this.read);
      const now = JSON.stringify([...this.all].map(([what, places]) => [what, ...[...places.values()].map(kindOf)]));
      if (now === before) break;
      before = now;
    }
    this.forget();
    this.state = 'known';
  }
}
