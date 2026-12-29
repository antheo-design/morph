/** What a selector can ask of an element. */
export interface Subject {
  readonly tag: string;
  get(attribute: string): string | null;
  readonly around: Subject | null;
}

type Test = (subject: Subject) => boolean;

// `\31 a` is `1a`, as `CSS.escape` writes it
const NAME = /^-?(?:[a-z_\u00a0-\uffff]|\\(?:[0-9a-f]{1,6} ?|[^0-9a-f]))(?:[\w\u00a0-\uffff-]|\\(?:[0-9a-f]{1,6} ?|[^0-9a-f]))*/i;
const plain = (name: string): string => name.replace(/\\([0-9a-f]{1,6}) ?|\\(.)/gi, (_, code: string | undefined, char: string) => (code ? String.fromCodePoint(parseInt(code, 16)) : char));

const OPERATORS: { readonly [operator: string]: (is: string, wanted: string) => boolean } = {
  '=': (is, wanted) => is === wanted,
  '~=': (is, wanted) => is.split(/\s+/).includes(wanted),
  '|=': (is, wanted) => is === wanted || is.startsWith(`${wanted}-`),
  '^=': (is, wanted) => !!wanted && is.startsWith(wanted),
  '$=': (is, wanted) => !!wanted && is.endsWith(wanted),
  '*=': (is, wanted) => !!wanted && is.includes(wanted),
};

/** Tags that can be disabled. */
const CONTROL = /^(?:button|input|select|textarea|fieldset|option|optgroup)$/;

/**
 * Reads the selectors an app asks with: tags, classes, ids, attributes, `:not()`, `:is()`, `:disabled`, and one element
 * inside another (`ul li`, `ul > li`). There is no mouse to hover with, and a phone shows no focus ring.
 */
class Reader {
  private at = 0;
  constructor(private readonly text: string) {}

  list(end = ''): Test[] {
    const tests = [this.whole(end)];
    while (this.take(',')) tests.push(this.whole(end));
    return tests;
  }

  private get rest(): string {
    return this.text.slice(this.at);
  }

  private take(what: string): boolean {
    const isNext = this.rest.startsWith(what);
    if (isNext) this.at += what.length;
    return isNext;
  }

  private match(pattern: RegExp): RegExpExecArray | null {
    const found = pattern.exec(this.rest);
    if (found) this.at += found[0].length;
    return found;
  }

  private name(): string {
    const found = this.match(NAME);
    if (!found) throw new SyntaxError(`'${this.text}' is not a selector that can be read here`);
    return plain(found[0]);
  }

  /** `[role=menu] button`: from the outside in. */
  private whole(end: string): Test {
    this.match(/^\s+/);
    let test = this.one();
    for (;;) {
      const between = this.match(/^\s*>\s*|^\s+/)?.[0];
      if (!between || (!between.includes('>') && (!this.rest || this.rest.startsWith(',') || (end && this.rest.startsWith(end))))) break;
      const [outer, inner] = [test, this.one()];
      test = (subject) => {
        if (!inner(subject)) return false;
        if (between.includes('>')) return !!subject.around && outer(subject.around);
        for (let { around } = subject; around; { around } = around) if (outer(around)) return true;
        return false;
      };
    }
    return test;
  }

  private one(): Test {
    const tests: Test[] = [];
    if (this.take('*')) tests.push(() => true);
    else if (NAME.test(this.rest)) {
      const tag = this.name().toLowerCase();
      tests.push((s) => s.tag === tag);
    }
    for (;;) {
      if (this.take('.')) {
        const name = this.name();
        tests.push((s) => (s.get('class') ?? '').split(/\s+/).includes(name));
      } else if (this.take('#')) {
        const name = this.name();
        tests.push((s) => s.get('id') === name);
      } else if (this.take('[')) tests.push(this.attribute());
      else if (this.take(':')) tests.push(this.state());
      else break;
    }
    if (!tests.length) this.name();
    return (subject) => tests.every((test) => test(subject));
  }

  private attribute(): Test {
    this.match(/^\s+/);
    const name = this.name().toLowerCase();
    const [, operator, , quoted, bare] = this.match(/^\s*([~|^$*]?=)\s*(?:(["'])((?:\\.|(?!\2)[^])*)\2|([^\]\s]+))/) ?? [];
    this.match(/^\s*(?:[is]\s*)?\]/);
    if (!operator) return (s) => s.get(name) !== null;
    const wanted = plain(quoted ?? bare ?? '');
    return (s) => {
      const is = s.get(name);
      return is !== null && !!OPERATORS[operator]?.(is, wanted);
    };
  }

  private state(): Test {
    const name = this.name();
    if (this.take('(')) {
      const tests = this.list(')');
      this.match(/^\s*\)/);
      return name === 'not' ? (s) => !tests.some((test) => test(s)) : (s) => tests.some((test) => test(s));
    }
    if (name === 'disabled') return (s) => CONTROL.test(s.tag) && s.get('disabled') !== null;
    if (name === 'enabled') return (s) => CONTROL.test(s.tag) && s.get('disabled') === null;
    // `:hover`, `:focus-visible`: a finger never makes them so
    return () => false;
  }
}

const read = new Map<string, Test[]>();

/** Whether an element fits a selector. */
export function matches(subject: Subject, selector: string): boolean {
  let tests = read.get(selector);
  if (!tests) {
    tests = new Reader(selector).list();
    // selectors with an id in them are many
    if (read.size > 500) read.clear();
    read.set(selector, tests);
  }
  return tests.some((test) => test(subject));
}
