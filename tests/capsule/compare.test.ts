import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { differences, packer, unpacker, type Capsule } from '../../src/capsule/index.js';

/** A capsule of one component with these cells. */
function capsule(cells: Record<string, unknown>, more: Record<string, Record<string, unknown>> = {}): Capsule {
  const { things, pack } = packer();
  const packed = (of: Record<string, unknown>): Capsule['instances'][number]['cells'] =>
    Object.entries(of).map(([name, value]) => {
      const done = pack(value);
      assert.ok('value' in done);
      return [name, done.value];
    });
  const instances: Capsule['instances'] = [{ place: [], component: 'Root', cells: packed(cells) }, ...Object.entries(more).map(([name, of], i) => ({ place: [[name, i]] as [string, number][], component: name, cells: packed(of) }))];
  return { format: 'antheo-capsule', version: 1, time: 0, root: 'Root', instances, elements: [], things, left: [] };
}
const names = (from: Capsule, to: Capsule): string[] => differences(from, to).map(({ place, name }) => [...place.flat(), name].join(' '));

describe('what differs between two capsules', () => {
  it('nothing, when they were packed from the same values in another order', () => {
    const [a, b] = [{ n: 1 }, { n: 2 }];
    const from = capsule({ rows: [a, b], chosen: b, text: 'x', none: undefined, no: NaN });
    const to = capsule({ chosen: b, no: NaN, none: undefined, rows: [a, b], text: 'x' });
    assert.deepStrictEqual(names(from, to), []);
  });

  it('a plain value, also one that only looks like another', () => {
    assert.deepStrictEqual(names(capsule({ a: 0, b: '1', c: null, d: 1 }), capsule({ a: -0, b: 1, c: undefined, d: 1 })), ['a', 'b', 'c']);
  });

  it('what is inside: a key, an order, a hole, a date, bytes', () => {
    const from = capsule({ a: { x: 1 }, b: { x: 1, y: 2 }, c: [1, , 3], d: new Date(5), e: new Uint8Array([1, 2]), f: new Map([[1, 2]]), g: new Set([1]) });
    const to = capsule({ a: { y: 1 }, b: { y: 2, x: 1 }, c: [1, undefined, 3], d: new Date(6), e: new Uint8Array([1, 3]), f: new Map([[1, 3]]), g: new Set([2]) });
    assert.deepStrictEqual(names(from, to), ['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    assert.deepStrictEqual(names(to, to), []);
  });

  it('which one of two alike objects is meant', () => {
    const rows = [{ n: 1 }, { n: 1 }];
    assert.deepStrictEqual(names(capsule({ rows, chosen: rows[0] }), capsule({ rows, chosen: rows[1] })).includes('chosen'), true);
  });

  it('a cell that is the same but shares an object with one that is not, so it stays one object', () => {
    const [a, b] = [{ n: 1 }, { n: 2 }];
    const from = capsule({ rows: [a, b], chosen: null, last: a, other: { n: 9 } });
    const to = capsule({ rows: [a, b], chosen: b, last: a, other: { n: 9 } });
    const found = differences(from, to);
    // `last` shares `a` with rows, and rows shares `b` with chosen
    assert.deepStrictEqual(found.map((d) => d.name), ['rows', 'chosen', 'last']);
    const value = unpacker(to.things);
    const [rows, chosen] = found.map((d) => value(d.value)) as [object[], object];
    assert.equal(rows[1], chosen);
  });

  it('values that hold themselves', () => {
    const ring = (n: number): object => {
      const one: Record<string, unknown> = { n };
      one.self = one;
      return one;
    };
    assert.deepStrictEqual(names(capsule({ a: ring(1) }), capsule({ a: ring(1) })), []);
    assert.deepStrictEqual(names(capsule({ a: ring(1) }), capsule({ a: ring(2) })), ['a']);
  });

  it('all cells of a component that is new', () => {
    assert.deepStrictEqual(names(capsule({ a: 1 }), capsule({ a: 1 }, { Row: { open: true, n: 2 } })), ['Row 0 open', 'Row 0 n']);
  });

  it('a wrong guess about which thing is which is taken back with the cell it was made in', () => {
    const [p, q] = [{ v: 1 }, { v: 2 }];
    // in `a` the first thing pairs before the second differs; `b` must still be free to pair rightly
    assert.deepStrictEqual(names(capsule({ a: [p, 1], b: q }), capsule({ a: [p, 2], b: q })), ['a']);
  });
});
