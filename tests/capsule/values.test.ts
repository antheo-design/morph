import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import { CAPSULE_FORMAT, CAPSULE_VERSION, packer, placeText, placesOf, readCapsule, unpacker, type Capsule, type Packed, type Thing } from '../../src/capsule/index.js';
import { fromBase64, toBase64 } from '../../src/capsule/values.js';

function capsule(cells: [string, Packed][], things: Thing[], extra: Partial<Capsule> = {}): Capsule {
  return { format: CAPSULE_FORMAT, version: CAPSULE_VERSION, time: 1, root: 'Card', instances: [{ place: [], component: 'Card', cells }], elements: [], things, left: [], ...extra };
}

/** Values there and back the way they really go: packed, written as text, read, checked, opened. */
function travel(values: Record<string, unknown>, unwrap?: (value: object) => object): Record<string, unknown> {
  const { things, pack } = packer({ unwrap });
  const cells = Object.entries(values).map(([name, value]): [string, Packed] => {
    const packed = pack(value);
    assert.ok('value' in packed, `${name} stayed behind: ${JSON.stringify(packed)}`);
    return [name, packed.value];
  });
  const read = readCapsule(JSON.stringify(capsule(cells, things)));
  assert.ok('capsule' in read, 'problem' in read ? read.problem : '');
  const open = unpacker(read.capsule.things);
  return Object.fromEntries((read.capsule.instances[0]?.cells ?? []).map(([name, packed]) => [name, open(packed)]));
}
const back = <T>(value: T): T => travel({ value }).value as T;
const staysBehind = (value: unknown): { at: string; why: string } => {
  const packed = packer().pack(value);
  assert.ok('left' in packed, 'it travelled');
  return packed.left;
};

describe('capsule: values', () => {
  it('plain values come back as they were, also those JSON has no word for', () => {
    for (const value of ['', 'ü😀\u2028\u0000', '\ud800', 0, -1.5e300, true, false, null, undefined, NaN, Infinity, -Infinity, -0, 12345678901234567890n, -1n, Symbol.for('shared')]) {
      assert.ok(Object.is(back(value), value), String(value));
    }
  });

  it('a list that looks like a packed word is still a list', () => {
    assert.deepStrictEqual(back(['undefined']), ['undefined']);
    assert.deepStrictEqual(back([0]), [0]);
    assert.deepStrictEqual(back([['bigint', '3'], [7]]), [['bigint', '3'], [7]]);
  });

  it('objects, lists, maps, sets, dates, patterns, addresses and errors', () => {
    const value = {
      list: [1, [2, { three: 3 }]],
      map: new Map<unknown, unknown>([['b', 1], ['a', { x: new Set(['q', 'p']) }], [NaN, undefined]]),
      date: new Date(1_700_000_000_123),
      pattern: /a+\/b/giu,
      address: new URL('https://example.com/a?b=c#d'),
      error: new RangeError('too far'),
      bare: Object.assign(Object.create(null) as object, { a: 1 }),
      'a key with "quotes"': true,
    };
    assert.deepStrictEqual(back(value), value);
    // deepStrictEqual does not look at the order of a map
    assert.deepStrictEqual([...back(value).map.keys()], ['b', 'a', NaN]);
    assert.equal(back(value).address.href, value.address.href);
    const noDate = back(new Date(NaN));
    assert.ok(noDate instanceof Date && Number.isNaN(noDate.getTime()));
  });

  it('a search that goes on goes on where it was', () => {
    const search = /a/g;
    search.test('banana');
    assert.equal(back(search).lastIndex, 2);
  });

  it('holes of a list are not undefined', () => {
    const list = [1, , undefined, 4]; // eslint-disable-line no-sparse-arrays
    const there = back(list);
    assert.equal(there.length, 4);
    assert.equal(1 in there, false);
    assert.equal(2 in there, true);
  });

  it('numbers over bytes keep sharing them', () => {
    const buffer = new ArrayBuffer(16);
    const value = { all: new Uint8Array(buffer), end: new Float32Array(buffer, 8, 2), look: new DataView(buffer, 4, 8), big: new BigInt64Array([5n, -5n]) };
    value.end[0] = 1.5;
    const there = back(value);
    assert.deepStrictEqual(there, value);
    assert.equal(there.all.buffer, there.end.buffer);
    // 2 as a 32 bit number is the bytes 0, 0, 0, 64 (every machine we run on writes the small end first)
    there.end[1] = 2;
    assert.equal(there.all[15], 64);
  });

  it('what was one object is one object again, in the same cell, in another and inside itself', () => {
    const item: { name: string; list?: unknown[] } = { name: 'two' };
    const items = [{ name: 'one' }, item];
    item.list = items;
    const there = travel({ items, selected: item, chosen: new Set([item]), byItem: new Map([[item, items]]) });
    const list = there.items as (typeof item)[];
    assert.equal(there.selected, list[1]);
    assert.equal(list[1]?.list, list);
    assert.ok((there.chosen as Set<unknown>).has(list[1]));
    assert.equal((there.byItem as Map<unknown, unknown>).get(list[1]), list);
  });

  it('objects that look the same stay two', () => {
    const there = travel({ a: { x: 1 }, b: { x: 1 } });
    assert.notEqual(there.a, there.b);
  });

  it('a chain longer than the stack, there and back', () => {
    let chain: { next: unknown } | null = null;
    for (let i = 0; i < 100_000; i++) chain = { next: chain };
    let there = back(chain);
    let count = 0;
    for (; there; there = there.next as typeof there) count++;
    assert.equal(count, 100_000);
  });

  it('frozen objects are frozen again, and only those', () => {
    const there = back({ fixed: Object.freeze([1, { free: 1 }]) as readonly unknown[], free: [1] });
    assert.ok(Object.isFrozen(there.fixed));
    assert.ok(!Object.isFrozen(there.fixed[1]));
    assert.ok(!Object.isFrozen(there.free));
    assert.ok(!Object.isFrozen(there));
  });

  it('objects of another window travel as what they are', () => {
    const other = vm.runInNewContext('({ list: [1, 2], map: new Map([["a", new Date(5)]]), error: new TypeError("no") })') as Record<string, unknown>;
    assert.deepStrictEqual(back(other), { list: [1, 2], map: new Map([['a', new Date(5)]]), error: new TypeError('no') });
  });

  it('a framework takes off what it put around a value, and shared things stay shared', () => {
    const raw = { name: 'x' };
    const around = new Proxy(raw, {});
    const unwrap = (value: object): object => (value === around ? raw : value);
    const there = travel({ proxied: around, plain: raw }, unwrap);
    assert.equal(there.proxied, there.plain);
  });

  it('what cannot travel is named, with its place and the reason', () => {
    class Cart { items = []; } // eslint-disable-line @typescript-eslint/no-extraneous-class
    class Sorted extends Map {} // eslint-disable-line @typescript-eslint/no-extraneous-class
    const cases: [unknown, string, RegExp][] = [
      [() => 1, '', /function/],
      [{ items: [{}, {}, { onClick() {} }] }, 'items[2].onClick', /function/],
      [{ 'data-x': Symbol('own') }, '["data-x"]', /symbol/],
      [{ cart: new Cart() }, 'cart', /class Cart/],
      [new Map([['a', new Sorted()]]), '("a")', /class Sorted/],
      [{ load: Promise.resolve(1) }, 'load', /promise/],
      [{ get total() { return 1; } }, 'total', /getter/],
      [{ icon: { $$typeof: Symbol.for('react.transitional.element'), type: 'b' } }, 'icon', /markup/],
      [{ node: { nodeType: 1, nodeName: 'DIV' } }, 'node', /element of the page/],
      [Object.assign([1], { total: 1 }), 'total', /property put on a list/],
      [Object.assign(new Map(), { total: 1 }), '', /properties put on it/],
      [{ [Symbol('s')]: 1 }, '[Symbol(s)]', /under a symbol/],
      [new Error('a', { cause: 1 }), '', /cause/],
      [new WeakMap(), '', /WeakMap/],
      [JSON.parse('{"a":{"__proto__":{"admin":true}}}'), 'a.__proto__', /name/],
    ];
    for (const [value, at, why] of cases) {
      const left = staysBehind(value);
      assert.equal(left.at, at);
      assert.match(left.why, why);
    }
  });

  it('a value that stays behind leaves nothing in the capsule, and does not spoil the next one', () => {
    const shared = { a: 1 };
    const { things, pack } = packer();
    pack(['first']);
    assert.ok('left' in pack({ shared, deep: [{ no() {} }] }));
    assert.equal(things.length, 1);
    const after = pack({ shared });
    assert.ok('value' in after);
    assert.deepStrictEqual(unpacker(things)(after.value), { shared: { a: 1 } });
  });

  it('base64 agrees with Node for every length', () => {
    for (let n = 0; n < 40; n++) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 97 + n) & 255);
      assert.equal(toBase64(bytes), Buffer.from(bytes).toString('base64'));
      assert.deepStrictEqual([...fromBase64(toBase64(bytes))], [...bytes]);
    }
    const long = Uint8Array.from({ length: 50_000 }, (_, i) => i % 251);
    assert.equal(toBase64(long), Buffer.from(long).toString('base64'));
  });

  it('many made up values, with things shared and circles in them', () => {
    let seed = 7;
    const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 300; round++) {
      const pool: unknown[] = [];
      const make = (depth: number): unknown => {
        if (pool.length && random(6) === 0) return pool[random(pool.length)];
        const kind = random(depth > 3 ? 5 : 9);
        if (kind < 5) return [random(1000) - 500, `t${random(50)}`, undefined, NaN, null][kind];
        const held: unknown = kind === 5 ? {} : kind === 6 ? [] : kind === 7 ? new Map() : new Set();
        pool.push(held);
        for (let i = random(4); i > 0; i--) {
          if (held instanceof Map) held.set(`k${i}`, make(depth + 1));
          else if (held instanceof Set) held.add(make(depth + 1));
          else if (Array.isArray(held)) held.push(make(depth + 1));
          else (held as Record<string, unknown>)[`k${i}`] = make(depth + 1);
        }
        return held;
      };
      const value = { a: make(0), b: make(0), c: make(0) };
      const there = travel(value);
      assert.deepStrictEqual(there, value);
      assert.deepStrictEqual(sharing(there), sharing(value), `round ${round}`);
    }
  });
});

/** Which places of a value hold the same object, as a list of numbers in the order of a walk. */
function sharing(root: unknown): number[] {
  const seen = new Map<unknown, number>();
  const out: number[] = [];
  const walk = (value: unknown): void => {
    if (typeof value !== 'object' || value === null) return;
    const before = seen.get(value);
    out.push(before ?? -1);
    if (before !== undefined) return;
    seen.set(value, seen.size);
    if (value instanceof Map) for (const [k, v] of value) (walk(k), walk(v));
    else if (value instanceof Set) for (const v of value) walk(v);
    else for (const v of Object.values(value)) walk(v);
  };
  walk(root);
  return out;
}

describe('capsule: reading one that came from outside', () => {
  const good = (): Capsule => {
    const { things, pack } = packer();
    const packed = pack({ list: [1, new Map([['a', new Uint8Array([1, 2, 3])]])], when: new Date(5), what: /a/g, bad: new Error('x'), link: new URL('https://example.com') });
    assert.ok('value' in packed);
    return capsule([['open', true], ['data', packed.value]], things, {
      elements: [{ tag: 'input', nth: 2, text: 'hal', focused: true, selection: [1, 2, 'none'] }, { tag: 'video', nth: 0, media: { time: 3, playing: true, volume: 1, muted: false, rate: 1 } }],
      left: [{ place: [['Row', 1]], name: 'socket', at: '', why: 'it is an object of the class WebSocket' }],
    });
  };
  const problem = (change: (c: any) => void): string => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const c = structuredClone(good());
    change(c);
    const read = readCapsule(JSON.stringify(c));
    assert.ok('problem' in read, 'it was accepted');
    return read.problem;
  };

  it('accepts what we write', () => assert.ok('capsule' in readCapsule(JSON.stringify(good()))));

  it('refuses each part that is wrong, and says where', () => {
    assert.match(problem((c) => (c.format = 'x')), /format/);
    assert.match(problem((c) => (c.version = 2)), /version 2.*reads version 1/);
    assert.match(problem((c) => (c.code = 'alert(1)')), /"code"/);
    assert.match(problem((c) => (c.instances[0].cells[1][1] = [99])), /cells\[1\] asks for thing 99/);
    assert.match(problem((c) => (c.instances[0].cells[1][1] = [-1])), /thing -1/);
    assert.match(problem((c) => (c.instances[0].cells[1][1] = [0.5])), /thing 0.5/);
    assert.match(problem((c) => (c.instances[0].cells[1][1] = { a: 1 })), /not a packed value/);
    assert.match(problem((c) => (c.instances[0].cells[1][1] = ['eval', '1'])), /not a packed value/);
    assert.match(problem((c) => c.instances[0].cells.push(['open', false])), /second one called "open"/);
    assert.match(problem((c) => c.instances.push(c.instances[0])), /stands where another/);
    assert.match(problem((c) => (c.instances[0].place = [['Row', -1]])), /how many came before/);
    assert.match(problem((c) => c.things[0].entries.push(['__proto__', [1]])), /__proto__/);
    assert.match(problem((c) => c.things.push({ is: 'function', source: 'alert(1)' })), /kind of thing we do not know/);
    assert.match(problem((c) => (c.things.find((t: Thing) => t.is === 'regexp').source = '(')), /not a pattern/);
    assert.match(problem((c) => (c.things.find((t: Thing) => t.is === 'url').href = 'nowhere')), /not an address/);
    assert.match(problem((c) => (c.things.find((t: Thing) => t.is === 'error').name = 'Cart')), /error we know/);
    assert.match(problem((c) => (c.things.find((t: Thing) => t.is === 'bytes').data = '%%%%')), /base64/);
    assert.match(problem((c) => (c.things.find((t: Thing) => t.is === 'numbers').length = 4)), /past its bytes/);
    assert.match(problem((c) => (c.things.find((t: Thing) => t.is === 'numbers').bytes = [0])), /does not stand on bytes/);
    assert.match(problem((c) => (c.things.find((t: Thing) => t.is === 'numbers').kind = 'constructor')), /do not know/);
    assert.match(problem((c) => (c.elements[0].tag = 'input, body')), /which element/);
    assert.match(problem((c) => (c.elements[0].selection = [1, 2, 'up'])), /selection/);
    assert.match(problem((c) => (c.elements[1].media.volume = 9)), /out of range/);
    assert.match(problem((c) => (c.left[0].why = 1)), /why/);
    for (const text of ['', '[]', 'null', '{"format"', '7']) assert.ok('problem' in readCapsule(text));
  });

  it('a capsule changed at any one place is refused or opens without a throw', () => {
    const text = JSON.stringify(good());
    let refused = 0;
    let opened = 0;
    const put: unknown[] = [null, -1, 1e9, 'x', [], {}, [0], ['NaN'], true, [[['a', 0]]]];
    const paths: (string | number)[][] = [];
    const walk = (value: unknown, path: (string | number)[]): void => {
      paths.push(path);
      if (typeof value === 'object' && value !== null) for (const [k, v] of Object.entries(value)) walk(v, [...path, Array.isArray(value) ? Number(k) : k]);
    };
    walk(JSON.parse(text), []);
    for (const path of paths.slice(1)) {
      for (const other of put) {
        const changed = JSON.parse(text);
        let at = changed;
        for (const part of path.slice(0, -1)) at = at[part];
        at[path[path.length - 1] as string] = other;
        const read = readCapsule(changed);
        if ('problem' in read) {
          refused++;
          continue;
        }
        opened++;
        const open = unpacker(read.capsule.things);
        for (const instance of read.capsule.instances) for (const [, packed] of instance.cells) open(packed);
        read.capsule.things.forEach((_, i) => open([i]));
      }
    }
    assert.ok(refused > opened, `${refused} refused, ${opened} opened`);
  });

  it('opening never changes what every object is', () => {
    const { things, pack } = packer();
    const packed = pack({ constructor: { prototype: { admin: true } }, toString: 'x' });
    assert.ok('value' in packed);
    const there = unpacker(things)(packed.value) as Record<string, unknown>;
    assert.equal(({} as Record<string, unknown>).admin, undefined);
    assert.equal(there.toString, 'x');
  });
});

describe('capsule: places', () => {
  interface One { name: string; parent: One | null; at: number }
  const standing = { component: (o: One) => o.name, parent: (o: One) => o.parent, order: (a: One, b: One) => a.at - b.at };

  it('counts each component under its parent in the order of the page, not of making', () => {
    const root: One = { name: 'List', parent: null, at: 0 };
    const second: One = { name: 'Row', parent: root, at: 5 };
    const first: One = { name: 'Row', parent: root, at: 2 };
    const button: One = { name: 'Button', parent: root, at: 3 };
    const inside: One = { name: 'Row', parent: second, at: 6 };
    const places = placesOf([inside, second, root, first, button], standing);
    assert.deepStrictEqual(places.get(root), []);
    assert.deepStrictEqual(places.get(first), [['Row', 0]]);
    assert.deepStrictEqual(places.get(button), [['Button', 0]]);
    assert.deepStrictEqual(places.get(second), [['Row', 1]]);
    assert.deepStrictEqual(places.get(inside), [['Row', 1], ['Row', 0]]);
    assert.equal(placeText(places.get(inside) ?? []), 'Row 2 › Row');
  });
});
